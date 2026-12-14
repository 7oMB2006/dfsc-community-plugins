import base64
import copy
import contextlib
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location('marketplace', Path(__file__).resolve().parents[1] / 'scripts/marketplace.py')
m = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(m)


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def hashes(path, data):
    return {'path': path, 'size': len(data), 'sha256': hashlib.sha256(data).hexdigest(),
            'gitBlobSha': hashlib.sha1(b'blob ' + str(len(data)).encode() + b'\0' + data).hexdigest()}


def hashes_fixture(data):
    """Lock rows for a fixture bundle, in the same order the market stores them."""
    return [hashes(path, content) for path, content in sorted(data.items())]


class MarketplaceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='marketplace-中文-')
        self.root = Path(self.temp.name).resolve()
        self.raw = {}
        self.config = {'schemaVersion': 1, 'marketplaceName': 'dfsc-community', 'plugins': []}
        self.lock = {'schemaVersion': 1, 'plugins': []}
        for ident in ('beta-plugin', 'alpha-plugin'):
            src = {'repository': 'example/' + ident, 'commit': 'a' * 40, 'path': 'resources/plugin'}
            item = {'id': ident, 'description': 'Fixture ' + ident, 'source': src,
                    'license': 'MIT', 'readme': 'docs/plugins/' + ident + '.md'}
            data = {'README.md': b'Upstream documentation\n', 'commands/help.md': b'Fixture command\n',
                    'step.plugin.json': json.dumps({'id': ident, 'version': '1.0.0', 'commands': ['commands']}).encode()}
            self.raw[ident] = data
            self.config['plugins'].append(item)
            self.lock['plugins'].append({'id': ident, 'source': copy.deepcopy(src),
                                        'files': [hashes(path, content) for path, content in sorted(data.items())]})
            guide = self.root / item['readme']
            guide.parent.mkdir(parents=True, exist_ok=True)
            guide.write_text('Reviewed guide for ' + ident + '\n', encoding='utf-8')
            for directory in (self.root / 'sources' / ident, self.root / 'plugins' / ident):
                for path, content in data.items():
                    target = directory / path
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(content)
            (self.root / 'plugins' / ident / 'README.md').write_bytes(guide.read_bytes())
        self.save()
        # Independent expected native declaration, deliberately sorted despite author order.
        write_json(self.root / '.step-plugin/marketplace.json', {
            'name': 'dfsc-community', 'plugins': [
                {'name': name, 'source': './plugins/' + name, 'description': 'Fixture ' + name}
                for name in ('alpha-plugin', 'beta-plugin')]})

    def tearDown(self):
        self.temp.cleanup()

    def save(self):
        write_json(self.root / 'registry.json', self.config)
        write_json(self.root / 'registry.lock.json', self.lock)

    def active(self):
        return {p.relative_to(self.root).as_posix(): p.read_bytes()
                for folder in ('plugins', '.step-plugin') for p in (self.root / folder).rglob('*') if p.is_file()} | {
                    'registry.lock.json': (self.root / 'registry.lock.json').read_bytes()}

    def entry(self):
        return self.config['plugins'][1]

    def api(self, data=None, bad_blob=False, tree_extra=None, fail_blob=None):
        data = data or self.raw['alpha-plugin']
        blobs = {hashes(name, body)['gitBlobSha']: body for name, body in data.items()}
        entries = [{'path': 'resources/plugin/' + name, 'mode': '100644', 'type': 'blob',
                    'sha': hashes(name, body)['gitBlobSha'], 'size': len(body)} for name, body in data.items()]
        entries.extend(tree_extra or [])
        def fetch(endpoint):
            if '/commits/' in endpoint:
                return {'sha': endpoint.rsplit('/', 1)[1], 'tree': {'sha': 'c' * 40}}
            if '/trees/' in endpoint:
                return {'sha': 'c' * 40, 'truncated': False, 'tree': entries}
            sha = endpoint.rsplit('/', 1)[1]
            if sha == fail_blob:
                raise m.MarketError('Synthetic connection failure')
            content = blobs[sha] + (b'tampered' if bad_blob else b'')
            return {'sha': sha, 'encoding': 'base64', 'content': base64.b64encode(content).decode()}
        return fetch

    def test_native_marketplace_contains_multiple_plugins(self):
        result = m.validate(self.root)
        self.assertEqual(result['plugins'], ['alpha-plugin', 'beta-plugin'])
        self.assertEqual(result['marketplace'], 'dfsc-community')

    def test_duplicate_ids_and_ambiguous_json_are_rejected(self):
        self.config['plugins'].append(copy.deepcopy(self.entry()))
        self.save()
        with self.assertRaisesRegex(m.MarketError, 'Duplicate plugin'):
            m.validate(self.root)
        (self.root / 'registry.json').write_text('{"schemaVersion":1,"schemaVersion":2}')
        with self.assertRaisesRegex(m.MarketError, 'Duplicate JSON key'):
            m.validate(self.root)

    def test_registry_cannot_read_outside_its_reviewed_directory(self):
        self.entry()['readme'] = '../outside.md'
        self.save()
        with self.assertRaises(m.MarketError):
            m.validate(self.root)

    def test_installed_resource_drift_and_unlisted_files_are_detected(self):
        target = self.root / 'plugins/alpha-plugin/commands/help.md'
        target.write_text('Unexpected modified command')
        with self.assertRaisesRegex(m.MarketError, 'resource drift'):
            m.validate(self.root)
        target.write_bytes(self.raw['alpha-plugin']['commands/help.md'])
        (target.parent / 'extra.md').write_text('Unreviewed resource')
        with self.assertRaisesRegex(m.MarketError, 'Unexpected or missing'):
            m.validate(self.root)

    def test_offline_sync_uses_only_existing_reviewed_bytes(self):
        outcome = m.sync(self.root, 'alpha-plugin', self.root / 'sources/alpha-plugin')
        self.assertEqual(outcome['synchronized'], ['alpha-plugin'])
        self.assertEqual((self.root / 'plugins/alpha-plugin/README.md').read_bytes(),
                         (self.root / self.entry()['readme']).read_bytes())
        self.assertEqual(m.validate(self.root)['plugins'], ['alpha-plugin', 'beta-plugin'])

    def test_offline_hash_mismatch_preserves_active_packages(self):
        before = self.active()
        (self.root / 'sources/alpha-plugin/commands/help.md').write_text('Modified upstream file')
        with self.assertRaisesRegex(m.MarketError, 'hash mismatch'):
            m.sync(self.root, 'alpha-plugin', self.root / 'sources/alpha-plugin')
        self.assertEqual(self.active(), before)

    def test_offline_directory_does_not_claim_a_different_commit(self):
        self.entry()['source']['commit'] = 'b' * 40
        self.save()
        with self.assertRaisesRegex(m.MarketError, 'matching reviewed source lock'):
            m.sync(self.root, 'alpha-plugin', self.root / 'sources/alpha-plugin')

    def test_symbolic_links_are_not_followed(self):
        path = self.root / 'sources/alpha-plugin/commands/help.md'
        path.unlink()
        try:
            path.symlink_to(self.root / 'registry.json')
        except OSError:
            self.skipTest('Host does not permit symlink fixtures')
        before = self.active()
        with self.assertRaisesRegex(m.MarketError, 'Symbolic links'):
            m.sync(self.root, 'alpha-plugin', self.root / 'sources/alpha-plugin')
        self.assertEqual(self.active(), before)

    def test_network_blob_tampering_and_partial_download_preserve_previous_version(self):
        before = self.active()
        with self.assertRaisesRegex(m.MarketError, 'hash mismatch'):
            m.sync(self.root, 'alpha-plugin', fetch=self.api(bad_blob=True))
        last_blob = hashes('step.plugin.json', self.raw['alpha-plugin']['step.plugin.json'])['gitBlobSha']
        with self.assertRaisesRegex(m.MarketError, 'Synthetic connection'):
            m.sync(self.root, 'alpha-plugin', fetch=self.api(fail_blob=last_blob))
        self.assertEqual(self.active(), before)

    def test_remote_path_escape_and_git_links_are_rejected(self):
        for extra in [
            {'path': 'resources/plugin/../escape', 'mode': '100644', 'type': 'blob'},
            {'path': 'resources/plugin/link', 'mode': '120000', 'type': 'blob'},
            {'path': 'resources/plugin/submodule', 'mode': '160000', 'type': 'commit'},
        ]:
            with self.subTest(extra=extra), self.assertRaises(m.MarketError):
                m.sync(self.root, 'alpha-plugin', fetch=self.api(tree_extra=[extra]))
        self.assertFalse((self.root / 'escape').exists())

    def test_network_update_is_pinned_and_preserves_other_plugins(self):
        beta = {p.name: p.read_bytes() for p in (self.root / 'plugins/beta-plugin').iterdir() if p.is_file()}
        self.entry()['source']['commit'] = 'b' * 40
        self.save()
        data = {**self.raw['alpha-plugin'], 'step.plugin.json':
                json.dumps({'id': 'alpha-plugin', 'version': '1.1.0', 'commands': ['commands']}).encode()}
        m.sync(self.root, 'alpha-plugin', fetch=self.api(data))
        updated = json.loads((self.root / 'registry.lock.json').read_text())
        self.assertEqual(next(p for p in updated['plugins'] if p['id'] == 'alpha-plugin')['source']['commit'], 'b' * 40)
        self.assertEqual(json.loads((self.root / 'plugins/alpha-plugin/step.plugin.json').read_text())['version'], '1.1.0')
        self.assertEqual(beta, {p.name: p.read_bytes() for p in (self.root / 'plugins/beta-plugin').iterdir() if p.is_file()})

    def test_appearance_marker_bytes_are_synced_locked_and_hash_protected(self):
        beta = m.inventory(self.root / 'plugins/beta-plugin')
        marker = b'{ "schemaVersion": 1, "provider": "custom-background-v1" }\r\n'
        data = {**self.raw['alpha-plugin'], 'dfsc.appearance.json': marker,
                'step.plugin.json': m.encoded({
                    'id': 'alpha-plugin', 'version': '1.0.0',
                    'skills': [], 'commands': [], 'agents': [], 'mcpServers': {}})}
        m.sync(self.root, 'alpha-plugin', fetch=self.api(data))
        installed = self.root / 'plugins/alpha-plugin/dfsc.appearance.json'
        self.assertEqual(installed.read_bytes(), marker)
        locked = next(p for p in m.lockfile(self.root)['plugins'] if p['id'] == 'alpha-plugin')
        self.assertIn(hashes('dfsc.appearance.json', marker), locked['files'])
        self.assertEqual(m.validate(self.root)['plugins'], ['alpha-plugin', 'beta-plugin'])
        self.assertEqual(m.inventory(self.root / 'plugins/beta-plugin'), beta)

        installed.write_bytes(marker + b' ')
        with self.assertRaisesRegex(m.MarketError, r'resource drift: dfsc\.appearance\.json'):
            m.validate(self.root)
        self.assertEqual(m.inventory(self.root / 'plugins/beta-plugin'), beta)

    def test_write_failure_rolls_back_plugin_and_both_metadata_files(self):
        (self.root / self.entry()['readme']).write_text('New reviewed README\n')
        before = self.active()
        original = Path.replace
        failed = []
        def replace(path, target):
            if Path(target) == self.root / '.step-plugin/marketplace.json' and path.name.startswith('metadata-') and not failed:
                failed.append(True)
                raise OSError('Synthetic replacement failure')
            return original(path, target)
        with patch.object(Path, 'replace', replace), self.assertRaisesRegex(OSError, 'Synthetic replacement'):
            m.sync(self.root, 'alpha-plugin', self.root / 'sources/alpha-plugin')
        self.assertEqual(self.active(), before)
        self.assertFalse((self.root / '.community-sync.lock').exists())

    def test_retirement_removes_only_the_selected_entry_without_fetching(self):
        beta = m.inventory(self.root / 'plugins/beta-plugin')
        beta_lock = copy.deepcopy(self.lock['plugins'][0])
        guide = (self.root / self.entry()['readme']).read_bytes()
        with patch.object(m, 'fetch_source') as fetch:
            result = m.sync(self.root, retire='alpha-plugin')
        fetch.assert_not_called()
        self.assertEqual(result['retired'], ['alpha-plugin'])
        self.assertEqual(result['synchronized'], [])
        self.assertEqual(m.validate(self.root)['plugins'], ['beta-plugin'])
        self.assertFalse((self.root / 'plugins/alpha-plugin').exists())
        self.assertEqual((self.root / self.entry()['readme']).read_bytes(), guide)
        self.assertEqual(m.inventory(self.root / 'plugins/beta-plugin'), beta)
        self.assertEqual(m.lockfile(self.root)['plugins'], [beta_lock])
        self.assertEqual(m.registry(self.root)['plugins'], [self.config['plugins'][0]])
        m.sync(self.root, retire='beta-plugin')
        self.assertEqual(m.validate(self.root)['plugins'], [])

    def test_retirement_rejects_unknown_ids_paths_and_sync_options(self):
        before = self.active()
        registry = (self.root / 'registry.json').read_bytes()
        for options in ({'retire': 'unknown'}, {'retire': '../alpha-plugin'},
                        {'retire': 'alpha-plugin', 'ident': 'beta-plugin'},
                        {'retire': 'alpha-plugin', 'source_dir': self.root / 'sources/alpha-plugin'}):
            with self.subTest(options=options), self.assertRaises(m.MarketError):
                m.sync(self.root, **options)
            self.assertEqual(self.active(), before)
            self.assertEqual((self.root / 'registry.json').read_bytes(), registry)

    def test_retirement_refuses_resource_drift_instead_of_deleting_local_changes(self):
        target = self.root / 'plugins/alpha-plugin/commands/help.md'
        target.write_bytes(b'Local change to preserve\n')
        before = self.active()
        registry = (self.root / 'registry.json').read_bytes()
        with self.assertRaisesRegex(m.MarketError, 'resource drift'):
            m.sync(self.root, retire='alpha-plugin')
        self.assertEqual(self.active(), before)
        self.assertEqual((self.root / 'registry.json').read_bytes(), registry)
        self.assertFalse((self.root / '.community-sync.lock').exists())

    def test_retirement_rolls_back_resources_and_all_metadata_on_failure(self):
        before = self.active()
        registry = (self.root / 'registry.json').read_bytes()
        original = Path.replace
        for failing_file in ('.step-plugin/marketplace.json', 'registry.json'):
            failed = []
            def replace(path, target):
                if Path(target) == self.root / failing_file and path.name.startswith('metadata-') and not failed:
                    failed.append(True)
                    raise OSError('Synthetic retirement failure')
                return original(path, target)
            with self.subTest(failing_file=failing_file), patch.object(Path, 'replace', replace), \
                    self.assertRaisesRegex(OSError, 'Synthetic retirement failure'):
                m.sync(self.root, retire='alpha-plugin')
            self.assertTrue(failed)
            self.assertEqual(self.active(), before)
            self.assertEqual((self.root / 'registry.json').read_bytes(), registry)
            self.assertFalse((self.root / '.community-sync.lock').exists())

    def test_retirement_rolls_back_when_final_validation_fails(self):
        before = self.active()
        registry = (self.root / 'registry.json').read_bytes()
        original = m.validate
        def validate(root):
            if not (self.root / 'plugins/alpha-plugin').exists():
                raise m.MarketError('Synthetic post-retirement validation failure')
            return original(root)
        with patch.object(m, 'validate', validate), \
                self.assertRaisesRegex(m.MarketError, 'post-retirement validation failure'):
            m.sync(self.root, retire='alpha-plugin')
        self.assertEqual(self.active(), before)
        self.assertEqual((self.root / 'registry.json').read_bytes(), registry)
        self.assertFalse((self.root / '.community-sync.lock').exists())

    def test_cli_retirement_updates_the_native_marketplace(self):
        script = Path(__file__).resolve().parents[1] / 'scripts/sync-plugin.py'
        stdout = io.StringIO()
        with patch.object(sys, 'argv', [str(script), '--root', str(self.root), '--retire', 'alpha-plugin']), \
                patch.object(sys, 'path', [str(script.parent), *sys.path]), \
                contextlib.redirect_stdout(stdout):
            runpy.run_path(str(script), run_name='__main__')
        self.assertEqual(json.loads(stdout.getvalue())['retired'], ['alpha-plugin'])
        self.assertEqual(m.validate(self.root)['plugins'], ['beta-plugin'])

    def test_unsupported_entry_and_outside_resource_declarations_are_rejected(self):
        for change in [{'entry': 'run.py'}, {'commands': ['../outside']}, {'mcpServers': '../mcp.json'}]:
            data = {**self.raw['alpha-plugin']}
            manifest = json.loads(data['step.plugin.json'])
            manifest.update(change)
            data['step.plugin.json'] = json.dumps(manifest).encode()
            with self.subTest(change=change), self.assertRaises(m.MarketError):
                m.sync(self.root, 'alpha-plugin', fetch=self.api(data))

    def test_case_collisions_and_private_state_are_rejected(self):
        for name in ['.env', 'model.json', 'commands/HELP.md']:
            data = {**self.raw['alpha-plugin'], name: b'fixture-only'}
            with self.subTest(name=name), self.assertRaises(m.MarketError):
                m.sync(self.root, 'alpha-plugin', fetch=self.api(data))

    def test_directory_case_collisions_do_not_merge_on_windows_or_macos(self):
        data = {**self.raw['alpha-plugin'], 'Commands/second.md': b'Another command'}
        before = self.active()
        with self.assertRaisesRegex(m.MarketError, 'Case-colliding resource path'):
            m.sync(self.root, 'alpha-plugin', fetch=self.api(data))
        self.assertEqual(self.active(), before)

    def test_windows_reserved_names_illegal_characters_and_private_case_are_rejected(self):
        before = self.active()
        invalid = ['.ENV', 'docs/.Env.Example', 'docs/MODEL.JSON', 'docs/HUMAN.JSON',
                   'docs/NUL.txt', 'docs/CoM1.md', 'docs/LPT9', 'docs/COM¹.md',
                   'docs/help.md.', 'docs/help.md ', 'docs/a?.md', 'docs/a*.md',
                   'docs/a<.md', 'docs/a>.md', 'docs/a|.md', 'docs/a".md', 'docs/a:stream']
        for name in invalid:
            data = {**self.raw['alpha-plugin'], name: b'Fixture resource'}
            with self.subTest(name=name), self.assertRaises(m.MarketError):
                m.sync(self.root, 'alpha-plugin', fetch=self.api(data))
        self.assertEqual(self.active(), before)

    def test_curated_readme_overlay_cannot_create_a_case_collision(self):
        data = {**self.raw['alpha-plugin']}
        data['readme.md'] = data.pop('README.md')
        before = self.active()
        with self.assertRaisesRegex(m.MarketError, 'Case-colliding resource path'):
            m.sync(self.root, 'alpha-plugin', fetch=self.api(data))
        self.assertEqual(self.active(), before)

    def test_optional_manifest_fields_follow_the_native_parser_types(self):
        before = self.active()
        for change in [{'name': 123}, {'name': None}, {'description': False},
                       {'description': ['unexpected']}, {'mcpServers': None}]:
            data = {**self.raw['alpha-plugin']}
            manifest = json.loads(data['step.plugin.json'])
            manifest.update(change)
            data['step.plugin.json'] = json.dumps(manifest).encode()
            with self.subTest(change=change), self.assertRaises(m.MarketError):
                m.sync(self.root, 'alpha-plugin', fetch=self.api(data))
        self.assertEqual(self.active(), before)

    def test_cli_does_not_expose_invalid_tokens_or_transport_header_errors(self):
        script = Path(__file__).resolve().parents[1] / 'scripts/sync-plugin.py'
        for token in ['fixture_secret_never_log\n', 'fixture_secret_never_log']:
            stdout, stderr = io.StringIO(), io.StringIO()
            with self.subTest(control_character=token.endswith('\n')), \
                    patch.dict(os.environ, {'GH_TOKEN': token}), \
                    patch.object(m.urllib.request, 'Request', side_effect=ValueError('Authorization: Bearer ' + token)) as request, \
                    patch.object(m.urllib.request, 'build_opener') as network, \
                    patch.object(sys, 'argv', [str(script), '--root', str(self.root), '--plugin', 'alpha-plugin']), \
                    patch.object(sys, 'path', [str(script.parent), *sys.path]), \
                    contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr), \
                    self.assertRaises(SystemExit) as stopped:
                runpy.run_path(str(script), run_name='__main__')
            self.assertEqual(stopped.exception.code, 1)
            self.assertNotIn('fixture_secret_never_log', stdout.getvalue() + stderr.getvalue())
            self.assertNotIn('Traceback', stderr.getvalue())
            network.assert_not_called()
            if token.endswith('\n'):
                request.assert_not_called()

    def test_malformed_api_values_fail_without_displaying_response_contents(self):
        valid = self.api()
        before = self.active()
        for part in ('commit-tree', 'tree-path', 'blob-content'):
            def malformed(endpoint):
                value = valid(endpoint)
                if part == 'commit-tree' and '/commits/' in endpoint:
                    value['tree'] = ['fixture_private_response_never_log']
                if part == 'tree-path' and '/trees/' in endpoint:
                    value['tree'].append({'path': {'private': 'fixture_private_response_never_log'}})
                if part == 'blob-content' and '/blobs/' in endpoint:
                    value['content'] = {'private': 'fixture_private_response_never_log'}
                return value
            with self.subTest(part=part), self.assertRaises(m.MarketError) as stopped:
                m.sync(self.root, 'alpha-plugin', fetch=malformed)
            self.assertNotIn('fixture_private_response_never_log', str(stopped.exception))
        self.assertEqual(self.active(), before)

    def test_manifest_size_obeys_the_native_runtime_limit(self):
        data = {**self.raw['alpha-plugin']}
        data['step.plugin.json'] = json.dumps({'id': 'alpha-plugin', 'version': '1.0.0',
                                              'description': 'x' * (512 * 1024)}).encode()
        before = self.active()
        with self.assertRaisesRegex(m.MarketError, 'native parser limit'):
            m.sync(self.root, 'alpha-plugin', fetch=self.api(data))
        self.assertEqual(self.active(), before)

    def test_classification_is_optional_and_all_reviewed_categories_are_accepted(self):
        m.plugin_manifest(self.raw['alpha-plugin'], 'alpha-plugin')
        for category in ('development', 'research', 'text-documents', 'knowledge',
                         'audio-video', 'image-design', 'automation', 'themes'):
            data = {**self.raw['alpha-plugin'], 'dfsc.plugin.json': m.encoded({
                'schemaVersion': 1, 'categories': [category], 'keywords': ['author wording']})}
            with self.subTest(category=category):
                m.plugin_manifest(data, 'alpha-plugin')
        for metadata in ({'schemaVersion': 1}, {'schemaVersion': 1, 'categories': [], 'keywords': []}):
            m.plugin_manifest({**self.raw['alpha-plugin'], 'dfsc.plugin.json': m.encoded(metadata)}, 'alpha-plugin')

    def test_classification_preserves_exact_author_bytes_and_locks_the_original_file(self):
        presentation = ('{ "schemaVersion": 1, "categories": ["research", "audio-video"],'
                        ' "keywords": ["视频研究", " ASR "], "authors": [{"name":"Fixture author"}] }\r\n').encode('utf-8')
        data = {**self.raw['alpha-plugin'], 'dfsc.plugin.json': presentation}
        (self.root / 'sources/alpha-plugin/dfsc.plugin.json').write_bytes(presentation)
        m.sync(self.root, 'alpha-plugin', fetch=self.api(data))
        self.assertEqual((self.root / 'plugins/alpha-plugin/dfsc.plugin.json').read_bytes(), presentation)
        locked = m.lockfile(self.root)
        entry = next(item for item in locked['plugins'] if item['id'] == 'alpha-plugin')
        self.assertIn(hashes('dfsc.plugin.json', presentation), entry['files'])
        self.assertEqual(m.read_json(self.root, 'registry.json'), self.config)
        self.assertEqual(m.read_json(self.root, '.step-plugin/marketplace.json'), m.native_manifest(self.config))
        m.sync(self.root, 'alpha-plugin', self.root / 'sources/alpha-plugin')
        self.assertEqual((self.root / 'plugins/alpha-plugin/dfsc.plugin.json').read_bytes(), presentation)

    def test_invalid_classification_is_rejected_before_sync_changes_active_resources(self):
        before = self.active()
        invalid = [
            {'categories': None}, {'categories': 'research'}, {'categories': [None]},
            {'categories': [1]}, {'categories': ['']}, {'categories': [' ']},
            {'categories': ['Research']}, {'categories': ['future-category']},
            {'categories': ['audio/video']}, {'categories': ['research', ' research ']},
            {'categories': ['development', 'research', 'knowledge', 'themes']},
            {'keywords': None}, {'keywords': 'ASR'}, {'keywords': [None]}, {'keywords': [1]},
            {'keywords': ['']}, {'keywords': [' ']}, {'keywords': ['two\nlines']},
            {'keywords': ['\x00']}, {'keywords': ['x' * 49]}, {'keywords': ['😀' * 25]},
            {'keywords': ['ASR', ' ASR ']}, {'keywords': ['a', 'b', 'c', 'd', 'e', 'f']},
        ]
        for change in invalid:
            data = {**self.raw['alpha-plugin'], 'dfsc.plugin.json': m.encoded({'schemaVersion': 1, **change})}
            with self.subTest(change=change), self.assertRaises(m.MarketError):
                m.sync(self.root, 'alpha-plugin', fetch=self.api(data))
            self.assertEqual(self.active(), before)
        self.assertFalse((self.root / '.community-sync.lock').exists())

    def test_classification_uses_host_utf16_and_whitespace_rules(self):
        for keyword in ('x' * 48, '😀' * 24, '\u0085', '\ufeffASR\ufeff'):
            data = {**self.raw['alpha-plugin'], 'dfsc.plugin.json': m.encoded({
                'schemaVersion': 1, 'categories': [' research '], 'keywords': [keyword]})}
            with self.subTest(keyword=keyword):
                m.plugin_manifest(data, 'alpha-plugin')
        for keywords in (['\ufeff'], ['ASR', '\ufeffASR\ufeff']):
            data = {**self.raw['alpha-plugin'], 'dfsc.plugin.json': m.encoded({
                'schemaVersion': 1, 'keywords': keywords})}
            with self.subTest(keywords=keywords), self.assertRaises(m.MarketError):
                m.plugin_manifest(data, 'alpha-plugin')

    def test_invalid_optional_presentation_schema_encoding_and_size_are_rejected(self):
        before = self.active()
        values = [b'not json', b'\xff', b'[]', b'null', b'{}',
                  b'{"schemaVersion":true}', b'{"schemaVersion":2}',
                  b'{"schemaVersion":1,"categories":[],"categories":["research"]}',
                  m.encoded({'schemaVersion': 1}).decode().encode('utf-16'),
                  m.encoded({'schemaVersion': 1, 'ignored': 'x' * (64 * 1024)})]
        for presentation in values:
            data = {**self.raw['alpha-plugin'], 'dfsc.plugin.json': presentation}
            with self.subTest(size=len(presentation)), self.assertRaises(m.MarketError):
                m.sync(self.root, 'alpha-plugin', fetch=self.api(data))
            self.assertEqual(self.active(), before)

    def test_vendored_and_offline_classification_are_validated_even_with_matching_hashes(self):
        presentation = m.encoded({'schemaVersion': 1, 'categories': ['unknown-category']})
        (self.root / 'plugins/alpha-plugin/dfsc.plugin.json').write_bytes(presentation)
        (self.root / 'sources/alpha-plugin/dfsc.plugin.json').write_bytes(presentation)
        self.lock['plugins'][1]['files'].append(hashes('dfsc.plugin.json', presentation))
        self.save()
        before = self.active()
        with self.assertRaisesRegex(m.MarketError, 'Unknown community category'):
            m.validate(self.root)
        with self.assertRaisesRegex(m.MarketError, 'Unknown community category'):
            m.sync(self.root, 'alpha-plugin', self.root / 'sources/alpha-plugin')
        self.assertEqual(self.active(), before)

    def desktop_fixture(self):
        entry = {'title': 'Fixture workspace', 'surface': 'main-view', 'symbol': 'bot',
                 'defaultPage': 'start', 'pages': [
                     {'id': 'start', 'title': '开始使用', 'document': 'docs/START.md'}]}
        files = {**self.raw['alpha-plugin'], 'docs/START.md': '# Fixture guide\n'.encode('utf-8')}
        return entry, files

    def test_desktop_entry_is_optional_and_preserves_local_resources(self):
        for surface in ('main-view', 'side-panel', 'window'):
            desktop, data = self.desktop_fixture()
            desktop['surface'] = surface
            data['dfsc.plugin.json'] = m.encoded({'schemaVersion': 1, 'desktop': desktop})
            with self.subTest(surface=surface):
                m.sync(self.root, 'alpha-plugin', fetch=self.api(data))
                self.assertEqual((self.root / 'plugins/alpha-plugin/dfsc.plugin.json').read_bytes(),
                                 data['dfsc.plugin.json'])
                self.assertEqual((self.root / 'plugins/alpha-plugin/docs/START.md').read_bytes(),
                                 data['docs/START.md'])
                locked = next(item for item in m.lockfile(self.root)['plugins']
                              if item['id'] == 'alpha-plugin')
                self.assertIn(hashes('docs/START.md', data['docs/START.md']), locked['files'])

    def test_invalid_desktop_declarations_preserve_the_installed_copy(self):
        before = self.active()
        invalid = [
            None, [], {},
            {'title': ''}, {'title': 'x' * 161}, {'title': 'two\nlines'},
            {'surface': 'iframe'}, {'surface': 'https://example.com'},
            {'symbol': 'arbitrary-code'}, {'script': 'run.js'},
            {'defaultPage': 'missing'}, {'pages': []},
            {'pages': [{'id': 'start', 'title': 'Start', 'document': '../secret.md'}]},
            {'pages': [{'id': 'start', 'title': 'Start', 'document': 'https://example.com/page.md'}]},
            {'pages': [{'id': 'start', 'title': 'Start', 'document': 'docs/missing.md'}]},
            {'pages': [{'id': 'start', 'title': 'Start', 'document': 'docs/page.html'}]},
            {'pages': [{'id': 'start-', 'title': 'Start', 'document': 'docs/START.md'}]},
            {'pages': [{'id': 'two--parts', 'title': 'Start', 'document': 'docs/START.md'}]},
            {'pages': [{'id': 'x' * 65, 'title': 'Start', 'document': 'docs/START.md'}]},
            {'pages': [{'id': 'start', 'title': 'Start', 'document': 'docs/START.md#anchor'}]},
            {'pages': [{'id': 'start', 'title': 'Start', 'document': 'docs/START.md', 'script': 'run.js'}]},
            {'pages': [{'id': 'start', 'title': 'Start', 'document': 'docs/START.md'}] * 2},
            {'pages': [{'id': 'page-' + str(i), 'title': 'Page', 'document': 'docs/START.md'}
                       for i in range(9)]},
            {'icon': {'light': '../icon.png'}}, {'icon': {'light': 'missing.png'}},
            {'icon': {'light': 'https://example.com/icon.png'}}, {'icon': {}},
            {'icon': {'dark': 'icon.png'}},
            {'connection': None}, {'connection': {}}, {'connection': {'protocol': 'custom'}},
            {'connection': {'protocol': 'agent-bridge-v1', 'method': 'task.create'}},
            {'connection': {'protocol': 'agent-bridge-v1', 'profile': '/private'}},
            {'connection': {'protocol': 'agent-bridge-v1'}, 'surface': 'window'},
            {'connection': {'protocol': 'agent-bridge-v1'}, 'surface': 'side-panel'},
            {'connection': {'protocol': 'agent-bridge-v1'}, 'defaultPage': 'connection',
             'pages': [{'id': 'connection', 'title': 'Conflict', 'document': 'docs/START.md'}]},
        ]
        for change in invalid:
            desktop, data = self.desktop_fixture()
            if isinstance(change, dict) and change:
                desktop.update(change)
            else:
                desktop = change
            data['dfsc.plugin.json'] = m.encoded({'schemaVersion': 1, 'desktop': desktop})
            with self.subTest(change=change), self.assertRaises(m.MarketError):
                m.sync(self.root, 'alpha-plugin', fetch=self.api(data))
            self.assertEqual(self.active(), before)

    def test_read_only_bridge_declaration_is_fixed_and_preserves_resource_bytes(self):
        desktop, data = self.desktop_fixture()
        desktop['connection'] = {'protocol': 'agent-bridge-v1'}
        data['dfsc.plugin.json'] = m.encoded({'schemaVersion': 1, 'desktop': desktop})
        m.sync(self.root, 'alpha-plugin', fetch=self.api(data))
        self.assertEqual((self.root / 'plugins/alpha-plugin/dfsc.plugin.json').read_bytes(),
                         data['dfsc.plugin.json'])
        m.validate(self.root)

    def test_connection_guides_preserve_optional_declared_page_references(self):
        for guides in ({}, {'setup': 'start'},
                       {'setup': 'start', 'firstTask': 'first-task', 'troubleshooting': 'start'}):
            desktop, data = self.desktop_fixture()
            desktop['pages'].append({'id': 'first-task', 'title': 'First task',
                                     'document': 'docs/FIRST_TASK.md'})
            desktop['connection'] = {'protocol': 'agent-bridge-v1', 'guides': guides}
            data['docs/FIRST_TASK.md'] = b'# First task\n'
            data['dfsc.plugin.json'] = m.encoded({'schemaVersion': 1, 'desktop': desktop})
            with self.subTest(guides=guides):
                m.sync(self.root, 'alpha-plugin', fetch=self.api(data))
                self.assertEqual((self.root / 'plugins/alpha-plugin/dfsc.plugin.json').read_bytes(),
                                 data['dfsc.plugin.json'])
                m.validate(self.root)

    def test_invalid_connection_guides_preserve_the_installed_copy(self):
        before = self.active()
        for guides in (None, [], 'start', 1, {'setup': 'missing'}, {'setup': 'connection'},
                       {'firstTask': 'https://example.com'}, {'troubleshooting': '../start'},
                       {'setup': 'docs/START.md'}, {'setup': ' start '}, {'setup': ''},
                       {'setup': None}, {'setup': 42}, {'setup': []}, {'setup': {}},
                       {'setup': 'start', 'command': 'powershell.exe'}, {'execute': 'start'}):
            desktop, data = self.desktop_fixture()
            desktop['connection'] = {'protocol': 'agent-bridge-v1', 'guides': guides}
            data['dfsc.plugin.json'] = m.encoded({'schemaVersion': 1, 'desktop': desktop})
            with self.subTest(guides=guides), self.assertRaises(m.MarketError):
                m.sync(self.root, 'alpha-plugin', fetch=self.api(data))
            self.assertEqual(self.active(), before)

    def test_desktop_icon_format_and_size_are_reviewed(self):
        png = b'\x89PNG\r\n\x1a\n' + b'\x00' * 8 + (32).to_bytes(4, 'big') * 2
        supported = [('icon.png', png), ('icon.JPG', b'\xff\xd8fixture'),
                     ('icon.jpeg', b'\xff\xd8fixture'),
                     ('icon.webp', b'RIFF\x00\x00\x00\x00WEBPfixture'),
                     ('icon.ico', b'\x00\x00\x01\x00fixture')]
        for name, icon in supported:
            desktop, data = self.desktop_fixture()
            desktop['icon'] = {'light': name}
            data.update({name: icon, 'dfsc.plugin.json': m.encoded({'schemaVersion': 1, 'desktop': desktop})})
            with self.subTest(name=name):
                m.plugin_manifest(data, 'alpha-plugin')
        for icon in (b'<svg><script/></svg>', png + b'x' * (128 * 1024),
                     png[:16] + (513).to_bytes(4, 'big') * 2):
            desktop, data = self.desktop_fixture()
            desktop['icon'] = {'light': 'icon.png'}
            data.update({'icon.png': icon, 'dfsc.plugin.json': m.encoded({'schemaVersion': 1, 'desktop': desktop})})
            with self.subTest(size=len(icon)), self.assertRaises(m.MarketError):
                m.plugin_manifest(data, 'alpha-plugin')
        for name in ('icon.bin', 'icon.svg', 'icon.png.txt'):
            desktop, data = self.desktop_fixture()
            desktop['icon'] = {'light': name}
            data.update({name: png, 'dfsc.plugin.json': m.encoded({'schemaVersion': 1, 'desktop': desktop})})
            with self.subTest(name=name), self.assertRaisesRegex(m.MarketError, 'icon extension'):
                m.plugin_manifest(data, 'alpha-plugin')

    def test_desktop_page_encoding_and_size_are_reviewed(self):
        desktop, data = self.desktop_fixture()
        desktop['pages'][0]['id'] = desktop['defaultPage'] = 'x' * 64
        data['dfsc.plugin.json'] = m.encoded({'schemaVersion': 1, 'desktop': desktop})
        m.plugin_manifest(data, 'alpha-plugin')
        for text in (b'\xff', b'x' * (256 * 1024 + 1)):
            desktop, data = self.desktop_fixture()
            data['docs/START.md'] = text
            data['dfsc.plugin.json'] = m.encoded({'schemaVersion': 1, 'desktop': desktop})
            with self.subTest(size=len(text)), self.assertRaises(m.MarketError):
                m.plugin_manifest(data, 'alpha-plugin')

    # --- executable bits -------------------------------------------------
    # Windows Git defaults to core.fileMode=false, so copying scripts into the
    # market used to publish them as 100644 regardless of the source mode.
    # These tests pin the behaviour that the reviewed mode is recorded in the
    # Git index instead of relying on working-copy permissions.

    def git(self, *args):
        import subprocess
        return subprocess.run(('git', '-C', str(self.root)) + args, check=True,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)

    def make_git_repo(self):
        self.git('init', '-q', '--initial-branch=fixture-main')
        self.git('config', 'user.email', 'fixture@example.invalid')
        self.git('config', 'user.name', 'Fixture')
        self.git('add', '-A')
        self.git('commit', '-qm', 'fixture baseline')

    def index_mode(self, path):
        line = self.git('--literal-pathspecs', 'ls-files', '-s', '--', path).stdout.strip()
        return line.split(None, 1)[0] if line else None

    def staged_bytes(self, path):
        """索引里当前记录的字节（不是工作区里的）。"""
        entry = self.git('--literal-pathspecs', 'ls-files', '-s', '--', path).stdout.strip()
        if not entry:
            return None
        sha = entry.split()[1]
        return subprocess.run(
            ('git', '-C', str(self.root), 'cat-file', 'blob', sha),
            check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE).stdout

    def test_record_omits_mode_for_plain_files(self):
        row = m.record('commands/help.md', b'Fixture command\n')
        self.assertNotIn('mode', row)
        self.assertEqual(row['size'], len(b'Fixture command\n'))

    def test_record_marks_executables_and_rejects_other_modes(self):
        row = m.record('scripts/run', b'#!/bin/sh\n', '100755')
        self.assertEqual(row['mode'], '100755')
        for bad in ('100664', '120000', '040000', None, ''):
            with self.subTest(mode=bad), self.assertRaises(m.MarketError):
                m.record('scripts/run', b'x', bad)

    def test_lock_accepts_absent_and_executable_modes_only(self):
        row = m.record('scripts/extra-run', b'#!/bin/sh\n')
        for mode in ('100644', '100755', None):
            locked = copy.deepcopy(row)
            if mode is not None:
                locked['mode'] = mode
            self.lock['plugins'][1]['files'] = [copy.deepcopy(existing)
                                                for existing in hashes_fixture(self.raw['alpha-plugin'])]
            self.lock['plugins'][1]['files'].append(locked)
            self.save()
            m.lockfile(self.root)  # must not raise
        locked = copy.deepcopy(row)
        locked['mode'] = '100664'
        self.lock['plugins'][1]['files'] = [copy.deepcopy(existing)
                                            for existing in hashes_fixture(self.raw['alpha-plugin'])]
        self.lock['plugins'][1]['files'].append(locked)
        self.save()
        with self.assertRaisesRegex(m.MarketError, 'Invalid resource mode'):
            m.lockfile(self.root)

    def test_index_modes_returns_none_outside_a_git_work_tree(self):
        self.assertIsNone(m.index_modes(self.root, ['registry.json']))

    def test_apply_index_modes_never_stages_into_an_enclosing_repository(self):
        # A fixture directory living inside some other checkout must not have its
        # paths staged into that outer repository.
        self.assertIsNone(m.index_modes(self.root, ['registry.json']))
        self.assertEqual(m.apply_index_modes(self.root, [{'path': 'registry.json', 'mode': '100755'}]),
                         {'previous': {}, 'added': [], 'worktree': {}})

    def test_apply_index_modes_does_not_replace_staged_content(self):
        """改权限位不能把工作区内容写进暂存区。

        `git update-index --chmod` 会顺带刷新条目，等于把工作区当前的字节存进去；
        调用方要的是「只改权限位」，暂存的内容必须原样保留。
        """
        self.make_git_repo()
        path = 'plugins/alpha-plugin/commands/help.md'
        target = self.root / path
        staged_before = self.staged_bytes(path)
        # 工作区改成别的内容，但故意不 add：暂存区仍是旧内容
        target.write_text('uncommitted working copy change\n', encoding='utf-8')
        self.assertNotEqual(target.read_bytes(), staged_before)

        m.apply_index_modes(self.root, [{'path': path, 'mode': '100755'}])

        self.assertEqual(self.index_mode(path), '100755', '执行位应已写入')
        self.assertEqual(self.staged_bytes(path), staged_before,
                         '暂存内容必须原样保留，不能被工作区的改动顶掉')

    def test_restore_index_modes_puts_back_both_mode_and_staged_content(self):
        """回滚要把权限位和暂存内容一起还原。"""
        self.make_git_repo()
        path = 'plugins/alpha-plugin/commands/help.md'
        target = self.root / path
        staged_before = self.staged_bytes(path)
        restore = m.apply_index_modes(self.root, [{'path': path, 'mode': '100755'}])
        target.write_text('worked on after sync\n', encoding='utf-8')

        m.restore_index_modes(self.root, restore)
        self.assertEqual(self.index_mode(path), '100644', '权限位应回到原值')
        self.assertEqual(self.staged_bytes(path), staged_before, '暂存内容也应回到原值')

    def test_sync_records_executable_bit_in_the_git_index(self):
        self.make_git_repo()
        data = dict(self.raw['alpha-plugin'])
        data['scripts/run'] = b'#!/bin/sh\necho fixture\n'
        fetch = self.api(data)
        self.assertNotIn('mode', hashes('scripts/run', data['scripts/run']))
        # Patch the source tree entry so the script is advertised as executable.
        original_api = self.api
        def api_with_executable(**_kwargs):
            fetch = original_api(data=data)
            def wrapped(endpoint):
                value = fetch(endpoint)
                if '/trees/' in endpoint:
                    for entry in value['tree']:
                        if entry['path'] == 'resources/plugin/scripts/run':
                            entry['mode'] = '100755'
                return value
            return wrapped
        m.sync(self.root, 'alpha-plugin', fetch=api_with_executable())
        locked = next(p for p in json.loads((self.root / 'registry.lock.json').read_text('utf-8'))['plugins']
                      if p['id'] == 'alpha-plugin')
        row = next(r for r in locked['files'] if r['path'] == 'scripts/run')
        self.assertEqual(row['mode'], '100755')
        self.assertEqual(self.index_mode('plugins/alpha-plugin/scripts/run'), '100755')
        # Plain files stay plain, and validate() accepts the result.
        self.assertEqual(self.index_mode('plugins/alpha-plugin/commands/help.md'), '100644')
        m.validate(self.root)

    def test_validate_rejects_a_vendored_mode_that_differs_from_the_lock(self):
        self.make_git_repo()
        data = dict(self.raw['alpha-plugin'])
        data['scripts/run'] = b'#!/bin/sh\necho fixture\n'
        original_api = self.api
        def api_with_executable(**_kwargs):
            fetch = original_api(data=data)
            def wrapped(endpoint):
                value = fetch(endpoint)
                if '/trees/' in endpoint:
                    for entry in value['tree']:
                        if entry['path'] == 'resources/plugin/scripts/run':
                            entry['mode'] = '100755'
                return value
            return wrapped
        m.sync(self.root, 'alpha-plugin', fetch=api_with_executable())
        m.validate(self.root)
        self.git('update-index', '--chmod=-x', '--', 'plugins/alpha-plugin/scripts/run')
        with self.assertRaisesRegex(m.MarketError, 'Vendored executable bit differs'):
            m.validate(self.root)

    def test_offline_sync_uses_locked_modes_and_plain_marketplace_readme(self):
        for row in self.lock['plugins'][1]['files']:
            row['mode'] = '100644' if row['path'] == 'step.plugin.json' else '100755'
        self.save()
        self.make_git_repo()
        base = 'plugins/alpha-plugin/'
        self.git('update-index', '--chmod=+x', '--', base + 'README.md')

        m.sync(self.root, 'alpha-plugin', source_dir=self.root / 'sources/alpha-plugin')

        self.assertEqual(self.index_mode(base + 'README.md'), '100644')
        self.assertEqual(self.index_mode(base + 'commands/help.md'), '100755')
        self.assertEqual(self.index_mode(base + 'step.plugin.json'), '100644')
        self.git('update-index', '--chmod=+x', '--', base + 'README.md')
        with self.assertRaisesRegex(m.MarketError, 'Vendored executable bit differs.*README'):
            m.validate(self.root)

    def test_sync_stages_ignored_and_bracketed_paths_without_touching_a_neighbor(self):
        (self.root / '.gitignore').write_bytes(b'dist/\n')
        self.make_git_repo()
        base = 'plugins/alpha-plugin/'
        neighbor = base + 'commands/item1.md'
        (self.root / neighbor).write_bytes(b'Staged local draft\n')
        self.git('add', '--', neighbor)
        data = dict(self.raw['alpha-plugin'])
        data.update({
            'commands/item1.md': b'Reviewed command bytes\n',
            'commands/item[1].md': b'Another reviewed command\n',
            'dist/\u4ea7\u7269.txt': b'Reviewed build bytes\r\n',
        })

        m.sync(self.root, 'alpha-plugin', fetch=self.api(data))

        self.assertEqual(self.staged_bytes(neighbor), b'Staged local draft\n')
        self.assertEqual(self.staged_bytes(base + 'commands/item[1].md'), data['commands/item[1].md'])
        self.assertEqual(self.staged_bytes(base + 'dist/\u4ea7\u7269.txt'), data['dist/\u4ea7\u7269.txt'])

    def test_sync_handles_a_resource_list_larger_than_windows_argv(self):
        self.make_git_repo()
        data = dict(self.raw['alpha-plugin'])
        large_inventory = {'assets/package-asset-' + 'a' * 50 + f'-{i:03d}.txt': b'Asset\n' for i in range(500)}
        data.update(large_inventory)
        base = 'plugins/alpha-plugin/'
        self.assertGreater(sum(len(base + path) + 1 for path in data), 32767)

        m.sync(self.root, 'alpha-plugin', fetch=self.api(data))

        modes = m.index_modes(self.root, [base + path for path in large_inventory])
        self.assertEqual(modes, {base + path: '100644' for path in large_inventory})

    def prepare_layout_change(self):
        changes = {
            'assets/icon': 'assets/icon/full.txt',
            'assets/cover/full.txt': 'assets/cover',
            'assets/Badge.txt': 'assets/badge.txt',
        }
        base = 'plugins/alpha-plugin/'
        before = dict(self.raw['alpha-plugin'])
        after = dict(before)
        for old, new in changes.items():
            target = self.root / (base + old)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(b'Previous resource\n')
            before[old] = target.read_bytes()
            after[new] = b'New reviewed resource\n'
        self.lock['plugins'][1]['files'] = hashes_fixture(before)
        self.save()
        self.make_git_repo()
        self.git('config', 'core.ignoreCase', 'true')
        return {base + old: base + new for old, new in changes.items()}, after

    def test_sync_replaces_layout_and_restores_it_if_validation_fails(self):
        changes, data = self.prepare_layout_change()
        files_before = self.active()
        index_before = m.index_entries(self.root)

        def check_replacements(root):
            entries = m.index_entries(root)
            for old, new in changes.items():
                self.assertNotIn(old, entries)
                self.assertIn(new, entries)

        def fail_after_replacements(root):
            check_replacements(root)
            raise m.MarketError('Synthetic post-index validation failure')

        with patch.object(m, 'validate', fail_after_replacements), \
                self.assertRaisesRegex(m.MarketError, 'post-index validation failure'):
            m.sync(self.root, 'alpha-plugin', fetch=self.api(data))

        self.assertEqual(self.active(), files_before)
        self.assertEqual(m.index_entries(self.root), index_before)
        m.sync(self.root, 'alpha-plugin', fetch=self.api(data))
        check_replacements(self.root)

    def test_sync_preserves_staged_edits_when_a_resource_becomes_a_directory(self):
        changes, data = self.prepare_layout_change()
        old = next(iter(changes))
        (self.root / old).write_bytes(b'Local change staged before sync\n')
        self.git('add', '--', old)
        files_before = self.active()
        index_before = m.index_entries(self.root)

        with self.assertRaisesRegex(m.MarketError, 'Synchronization would replace staged changes'):
            m.sync(self.root, 'alpha-plugin', fetch=self.api(data))

        self.assertEqual(self.active(), files_before)
        self.assertEqual(m.index_entries(self.root), index_before)

    def test_sync_does_not_recreate_an_explicitly_staged_deletion(self):
        self.make_git_repo()
        path = 'plugins/alpha-plugin/commands/help.md'
        self.git('rm', '--cached', '--', path)
        files_before = self.active()
        same_case = dict(self.raw['alpha-plugin'])
        renamed = dict(same_case)
        renamed['commands/HELP.md'] = renamed.pop('commands/help.md')

        for data in (same_case, renamed):
            with self.subTest(paths=sorted(data)), \
                    self.assertRaisesRegex(m.MarketError, 'Synchronization would replace staged changes'):
                m.sync(self.root, 'alpha-plugin', fetch=self.api(data))

            self.assertEqual(self.active(), files_before)
            self.assertIsNone(self.index_mode(path))


    # --- 未解决的合并冲突 -----------------------------------------------

    def make_unmerged_path(self, path):
        """让 `path` 处于真实的未解决合并冲突状态（stage 1/2/3）。"""
        self.make_git_repo()
        self.git('checkout', '-q', '-b', 'other')
        (self.root / path).write_text('theirs\n', encoding='utf-8')
        self.git('commit', '-qam', 'theirs')
        self.git('checkout', '-q', 'fixture-main')
        (self.root / path).write_text('ours\n', encoding='utf-8')
        self.git('commit', '-qam', 'ours')
        result = subprocess.run(('git', '-C', str(self.root), 'merge', 'other'),
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertEqual(self.stages(path), ['1', '2', '3'])

    def stages(self, path):
        rows = self.git('ls-files', '-s', '--', path).stdout.strip().splitlines()
        return [row.split()[2] for row in rows if row]

    def test_apply_index_modes_refuses_an_unmerged_path(self):
        """冲突条目不能在改执行位时被压成一条。

        未解决的冲突在同一路径上有三条记录（base/ours/theirs）。按普通路径
        改写只会留下一条 stage-0 条目，冲突就此消失且回滚也还原不了，
        所以必须在写入之前停下。
        """
        path = 'plugins/alpha-plugin/commands/help.md'
        self.make_unmerged_path(path)
        self.assertEqual(self.stages(path), ['1', '2', '3'], '前置条件：确实是冲突态')

        with self.assertRaisesRegex(m.MarketError, 'Unresolved Git conflicts'):
            m.apply_index_modes(self.root, [{'path': path, 'mode': '100755'}])

        self.assertEqual(self.stages(path), ['1', '2', '3'],
                         '拒绝之后冲突必须原样保留，不能被压平')

    def test_apply_index_modes_leaves_conflicts_alone_when_the_batch_is_clean(self):
        """干净路径照常处理，冲突路径只影响它自己。"""
        conflicted = 'plugins/alpha-plugin/commands/help.md'
        clean = 'plugins/alpha-plugin/README.md'
        self.make_unmerged_path(conflicted)

        with self.assertRaisesRegex(m.MarketError, 'Unresolved Git conflicts'):
            m.apply_index_modes(self.root, [
                {'path': clean, 'mode': '100755'},
                {'path': conflicted, 'mode': '100755'},
            ])

        self.assertEqual(self.stages(conflicted), ['1', '2', '3'])
        self.assertEqual(self.index_mode(clean), '100644',
                         '整批被拒时干净路径也不能被改动')

    def test_conflicted_paths_names_only_the_unmerged_subset(self):
        conflicted = 'plugins/alpha-plugin/commands/help.md'
        clean = 'plugins/alpha-plugin/README.md'
        self.make_unmerged_path(conflicted)
        self.assertEqual(m.conflicted_paths(self.root, [conflicted, clean]), [conflicted])
        self.assertEqual(m.conflicted_paths(self.root, [clean]), [])

    def assert_sync_rejected_before_staging(self, message, **options):
        before = self.active()
        registry = (self.root / 'registry.json').read_bytes()
        index = (self.root / '.git/index').read_bytes()
        with patch.object(m.tempfile, 'TemporaryDirectory', wraps=tempfile.TemporaryDirectory) as stage, \
                self.assertRaisesRegex(m.MarketError, message):
            m.sync(self.root, **options)
        stage.assert_not_called()
        self.assertEqual(self.active(), before)
        self.assertEqual((self.root / 'registry.json').read_bytes(), registry)
        self.assertEqual((self.root / '.git/index').read_bytes(), index)
        self.assertFalse((self.root / '.community-sync.lock').exists())

    def test_sync_stops_before_writing_when_a_resource_is_unmerged(self):
        path = 'plugins/alpha-plugin/commands/help.md'
        self.make_unmerged_path(path)
        data = dict(self.raw['alpha-plugin'])
        data['commands/help.md'] = b'# Help\n\nrewritten by sync\n'
        self.assert_sync_rejected_before_staging(
            'Unresolved Git conflicts.*' + path, ident='alpha-plugin', fetch=self.api(data))

    def test_sync_rejects_conflicts_in_resources_removed_by_the_new_version(self):
        path = 'plugins/alpha-plugin/commands/help.md'
        self.make_unmerged_path(path)
        data = dict(self.raw['alpha-plugin'])
        data['commands/new.md'] = data.pop('commands/help.md')
        self.assert_sync_rejected_before_staging(
            'Unresolved Git conflicts.*' + path, ident='alpha-plugin', fetch=self.api(data))

    def test_sync_rejects_conflicts_in_generated_marketplace_metadata(self):
        path = '.step-plugin/marketplace.json'
        self.make_unmerged_path(path)
        self.assert_sync_rejected_before_staging(
            r'Unresolved Git conflicts.*\.step-plugin/marketplace\.json',
            ident='alpha-plugin', fetch=self.api())

    def test_retire_rejects_conflicts_in_resources_even_if_worktree_matches(self):
        path = 'plugins/alpha-plugin/commands/help.md'
        self.make_unmerged_path(path)
        (self.root / path).write_bytes(self.raw['alpha-plugin']['commands/help.md'])
        self.assert_sync_rejected_before_staging(
            'Unresolved Git conflicts.*' + path, retire='alpha-plugin')

    def test_sync_leaves_conflicts_outside_its_targets_alone(self):
        path = 'local-notes.txt'
        (self.root / path).write_bytes(b'Fixture notes\n')
        self.make_unmerged_path(path)
        before = (self.root / path).read_bytes()

        result = m.sync(self.root, 'alpha-plugin', fetch=self.api())

        self.assertEqual(result['synchronized'], ['alpha-plugin'])
        self.assertEqual((self.root / path).read_bytes(), before)
        self.assertEqual(self.stages(path), ['1', '2', '3'])

    def test_sync_stops_before_staging_when_conflict_query_fails(self):
        self.make_git_repo()
        run = subprocess.run

        def fail_conflict_query(argv, **kwargs):
            if 'ls-files' in argv and '-u' in argv:
                return subprocess.CompletedProcess(argv, 1, '', 'Synthetic Git index error')
            return run(argv, **kwargs)

        with patch.object(m.subprocess, 'run', fail_conflict_query):
            self.assert_sync_rejected_before_staging(
                'Unable to read unresolved Git conflicts', ident='alpha-plugin', fetch=self.api())

    def test_sync_stops_before_staging_when_checkout_cannot_be_read(self):
        self.make_git_repo()
        run = subprocess.run

        def fail_worktree_query(argv, **kwargs):
            if 'rev-parse' in argv:
                return subprocess.CompletedProcess(argv, 1, '', 'Synthetic Git worktree error')
            return run(argv, **kwargs)

        with patch.object(m.subprocess, 'run', fail_worktree_query):
            self.assert_sync_rejected_before_staging(
                'Unable to confirm the marketplace Git work tree', ident='alpha-plugin', fetch=self.api())

    # --- 索引回滚与中文路径 ---------------------------------------------

    def test_restore_index_modes_puts_the_previous_bits_back(self):
        self.make_git_repo()
        path = 'plugins/alpha-plugin/commands/help.md'
        self.assertEqual(self.index_mode(path), '100644')
        before = m.index_entries(self.root, [path])[path]
        restore = m.apply_index_modes(self.root, [{'path': path, 'mode': '100755'}])
        self.assertEqual(restore['previous'], {path: before})
        self.assertEqual(restore['added'], [])
        self.assertEqual(self.index_mode(path), '100755')
        m.restore_index_modes(self.root, restore)
        self.assertEqual(self.index_mode(path), '100644', '回滚后索引应恢复原模式')
        self.assertEqual(m.index_entries(self.root, [path])[path], before,
                         '回滚后索引里的 blob 也要回到原值')

    def test_restore_index_modes_is_a_noop_for_an_empty_map(self):
        self.make_git_repo()
        self.assertEqual(m.restore_index_modes(self.root, {'previous': {}, 'added': [], 'worktree': {}}), [])

    def test_restore_index_modes_refuses_outside_a_git_work_tree(self):
        with self.assertRaisesRegex(m.MarketError, 'outside a Git work tree'):
            m.restore_index_modes(
                self.root,
                {'previous': {'registry.json': {'mode': '100644', 'sha': '0' * 40}}, 'added': []})

    def test_apply_index_modes_rolls_back_a_partially_applied_batch(self):
        """正向应用只成功了一半时，已经改掉的模式必须被撤回。"""
        self.make_git_repo()
        script = 'plugins/alpha-plugin/commands/help.md'
        plain = 'plugins/alpha-plugin/README.md'
        self.assertEqual(self.index_mode(script), '100644')
        self.assertEqual(self.index_mode(plain), '100644')
        original_run = m.subprocess.run
        state = {'calls': 0}

        def flaky_run(argv, **kwargs):
            if '--index-info' in argv and state['calls'] == 0:
                state['calls'] += 1
                # 只把第一个文件写进索引，第二个留在 100644：模拟「只应用了一半」
                payload = kwargs['input']
                first = payload.split(b'\0')[0] + b'\0'
                return original_run(argv, **{**kwargs, 'input': first})
            if '--index-info' in argv:
                state['calls'] += 1
            return original_run(argv, **kwargs)

        with patch.object(m.subprocess, 'run', flaky_run), \
                self.assertRaisesRegex(m.MarketError, 'still differ from the reviewed lock'):
            m.apply_index_modes(self.root, [
                {'path': script, 'mode': '100755'},
                {'path': plain, 'mode': '100755'},
            ])
        self.assertEqual(self.index_mode(script), '100644', '失败后已应用的那一半也必须回滚')
        self.assertEqual(self.index_mode(plain), '100644')
        self.assertGreater(state['calls'], 1, '回滚本身应当也写过索引')

    def test_failed_index_read_after_staging_leaves_nothing_new_in_the_index(self):
        """git add 成功但读回索引失败时，不得把这次新暂存的文件留在索引里。"""
        self.make_git_repo()
        path = 'plugins/alpha-plugin/scripts/run'
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text('#!/bin/sh\necho fixture\n', encoding='utf-8')
        self.assertIsNone(self.index_mode(path), '夹具里这个文件应为未跟踪状态')

        original = m.index_entries
        calls = {'n': 0}

        def flaky(root, names=None):
            calls['n'] += 1
            if calls['n'] == 2:  # Fail the read immediately after the index write.
                raise m.MarketError('Unable to read Git index modes')
            return original(root, names)

        with patch.object(m, 'index_entries', flaky), \
                self.assertRaisesRegex(m.MarketError, 'index modes'):
            m.apply_index_modes(self.root, [{'path': path, 'mode': '100755'}])
        self.assertIsNone(self.index_mode(path), '失败后不得留下这次新暂存的文件')

    def test_rollback_unstages_even_when_staged_bytes_differ_from_the_file(self):
        """回滚删暂存条目时不能被「暂存内容与工作区不同」挡住。

        `git rm --cached` 在这种状态下会拒绝并提示用 -f；Linux 上
        `core.fileMode=true` 时，索引还原成 644 而工作区是 755，也算一种差异。
        回滚本来就要把文件还原，所以这里只该动索引。
        """
        self.make_git_repo()
        path = 'plugins/alpha-plugin/scripts/run'
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text('#!/bin/sh\necho staged\n', encoding='utf-8')
        self.assertIsNone(self.index_mode(path), '起始应为未跟踪')

        original = m.index_entries
        calls = {'n': 0}

        def flaky(root, names=None):
            calls['n'] += 1
            if calls['n'] == 2:
                # 索引已写入：让工作区内容与暂存内容分叉，
                # 复刻 `git rm --cached` 会拒绝的那种状态。
                target.write_text('#!/bin/sh\necho worked-on-later\n', encoding='utf-8')
                raise m.MarketError('Unable to read Git index modes')
            return original(root, names)

        with patch.object(m, 'index_entries', flaky), \
                self.assertRaisesRegex(m.MarketError, 'index modes'):
            m.apply_index_modes(self.root, [{'path': path, 'mode': '100755'}])
        self.assertIsNone(self.index_mode(path), '回滚必须把这次新暂存的条目删掉')
        self.assertTrue(target.exists(), '只动索引，工作区文件要留着')

    @unittest.skipIf(os.name == 'nt', 'Windows 表达不了执行位；这条在 Linux CI 上跑')
    def test_plain_git_add_keeps_the_executable_bit(self):
        """同步之后普通 git add 不能把执行位丢掉。

        Linux/macOS 上 Git 从文件系统推导模式：只写索引、不给工作区加执行位的话，
        下一次普通 `git add` 会把它改回 100644。
        """
        self.make_git_repo()
        path = 'plugins/alpha-plugin/commands/help.md'
        target = self.root / path
        self.assertFalse(target.stat().st_mode & 0o111, '夹具起始没有执行位')

        m.apply_index_modes(self.root, [{'path': path, 'mode': '100755'}])
        self.assertEqual(self.index_mode(path), '100755', '索引里的执行位应已写入')
        self.assertTrue(target.stat().st_mode & 0o111, '工作区也要有执行位')

        self.git('add', '--', path)
        self.assertEqual(self.index_mode(path), '100755', '普通 git add 不应丢掉执行位')


    def test_sync_rolls_the_index_back_when_final_validation_fails(self):
        """同步在写完索引后失败时，索引不能留下新包的模式。"""
        self.make_git_repo()
        data = dict(self.raw['alpha-plugin'])
        data['scripts/run'] = b'#!/bin/sh\necho fixture\n'
        original_api = self.api

        def api_with_executable(**_kwargs):
            fetch = original_api(data=data)

            def wrapped(endpoint):
                value = fetch(endpoint)
                if '/trees/' in endpoint:
                    for entry in value['tree']:
                        if entry['path'] == 'resources/plugin/scripts/run':
                            entry['mode'] = '100755'
                return value
            return wrapped

        def failing_validate(root):
            raise m.MarketError('synthetic post-index validation failure')

        with patch.object(m, 'validate', failing_validate), \
                self.assertRaisesRegex(m.MarketError, 'post-index validation failure'):
            m.sync(self.root, 'alpha-plugin', fetch=api_with_executable())
        self.assertIsNone(self.index_mode('plugins/alpha-plugin/scripts/run'),
                          '同步失败回滚后，索引不应留下新包的可执行位')

    def test_sync_restores_files_when_the_index_rollback_itself_fails(self):
        """索引回滚失败不能让文件回滚被跳过，否则会留下半换过的包。"""
        self.make_git_repo()
        before = self.active()
        data = dict(self.raw['alpha-plugin'])
        data['commands/help.md'] = b'Replacement command that must not survive\n'
        data['scripts/run'] = b'#!/bin/sh\necho fixture\n'
        original_api = self.api

        def api_with_executable(**_kwargs):
            fetch = original_api(data=data)

            def wrapped(endpoint):
                value = fetch(endpoint)
                if '/trees/' in endpoint:
                    for entry in value['tree']:
                        if entry['path'] == 'resources/plugin/scripts/run':
                            entry['mode'] = '100755'
                return value
            return wrapped

        def failing_validate(root):
            raise m.MarketError('synthetic post-index validation failure')

        def failing_restore(root, restore):
            raise m.MarketError('synthetic index rollback failure')

        with patch.object(m, 'validate', failing_validate), \
                patch.object(m, 'restore_index_modes', failing_restore), \
                self.assertRaisesRegex(m.MarketError, 'index could not be restored') as caught:
            m.sync(self.root, 'alpha-plugin', fetch=api_with_executable())
        self.assertIn(
            'the files themselves were restored from backup', str(caught.exception),
            '错误信息应说明文件已回滚，避免让人以为仓库处于半换状态')
        self.assertEqual(
            self.active(), before,
            '索引回滚失败时仍必须恢复文件，不能留下半换过的包')

    def test_chinese_paths_survive_mode_round_trip(self):
        """中文路径在索引读写里必须按原样往返，不能被转义或截断。"""
        self.make_git_repo()
        chinese = 'plugins/alpha-plugin/脚本/构建.sh'
        target = self.root / 'plugins/alpha-plugin/脚本/构建.sh'
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text('#!/bin/sh\necho 中文路径\n', encoding='utf-8')
        self.git('add', '-A')
        self.git('commit', '-qm', 'chinese path fixture')
        self.assertEqual(self.index_mode(chinese), '100644')

        restore = m.apply_index_modes(self.root, [{'path': chinese, 'mode': '100755'}])
        self.assertEqual(restore['previous'], {chinese: {'mode': '100644', 'sha': m.index_entries(self.root, [chinese])[chinese]['sha']}})
        self.assertEqual(self.index_mode(chinese), '100755', '中文路径的可执行位应写入索引')
        self.assertEqual(m.index_modes(self.root, [chinese]), {chinese: '100755'},
                         '读取时路径应保持中文原样')

        m.restore_index_modes(self.root, restore)
        self.assertEqual(self.index_mode(chinese), '100644')

    def test_chinese_market_root_directory(self):
        """仓库根目录含中文时，git -C 与路径比较仍要工作。"""
        import subprocess
        chinese_root = self.root / '中文市场'
        chinese_root.mkdir()
        for args in (('init', '-q'), ('config', 'user.email', 'fixture@example.invalid'),
                     ('config', 'user.name', 'Fixture')):
            subprocess.run(('git',) + args, cwd=chinese_root, check=True,
                           stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        target = chinese_root / '脚本' / '运行.sh'
        target.parent.mkdir(parents=True)
        target.write_text('#!/bin/sh\n', encoding='utf-8')
        subprocess.run(('git', 'add', '-A'), cwd=chinese_root, check=True)
        subprocess.run(('git', 'commit', '-qm', '中文根'), cwd=chinese_root, check=True)

        restore = m.apply_index_modes(chinese_root, [{'path': '脚本/运行.sh', 'mode': '100755'}])
        self.assertEqual(restore['previous'], {'脚本/运行.sh': {'mode': '100644', 'sha': m.index_entries(chinese_root, ['脚本/运行.sh'])['脚本/运行.sh']['sha']}})
        line = subprocess.run(('git', 'ls-files', '-s', '--', '脚本/运行.sh'), cwd=chinese_root,
                              check=True, stdout=subprocess.PIPE, text=True, encoding='utf-8').stdout
        self.assertTrue(line.startswith('100755'), f'中文根目录下的模式未生效：{line!r}')


if __name__ == '__main__':
    unittest.main()
