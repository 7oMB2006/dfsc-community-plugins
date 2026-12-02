"""Pinned, declarative marketplace maintenance. No plugin code is executed here."""
import base64
import copy
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile
import urllib.error
import urllib.parse
import urllib.request

MAX_FILE = 8 * 1024 * 1024
MAX_TOTAL = 32 * 1024 * 1024
MAX_FILES = 1000
MAX_MANIFEST = 512 * 1024  # Step 0.6 readStepPluginManifest limit.
MAX_PRESENTATION = 64 * 1024
COMMUNITY_CATEGORIES = frozenset({
    'development', 'research', 'text-documents', 'knowledge',
    'audio-video', 'image-design', 'automation', 'themes',
})
JS_TRIM = (' \t\n\v\f\r\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005'
           '\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff')
HEX40 = re.compile(r'[0-9a-f]{40}')
HEX64 = re.compile(r'[0-9a-f]{64}')
NAME = re.compile(r'[a-z0-9][a-z0-9_-]{0,79}')
REPO = re.compile(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+')
RESERVED = re.compile(r'con|prn|aux|nul|com[1-9]|lpt[1-9]')
WINDOWS_DEVICE = re.compile(r'con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³]')
WINDOWS_INVALID = re.compile(r'[<>:"\\|?*]')
FORBIDDEN = {'.env', 'model.json', 'human.json', 'tasks.sqlite', 'delivery.json'}


class MarketError(ValueError):
    pass


def require(condition, message):
    if not condition:
        raise MarketError(message)


def safe_name(value):
    require(isinstance(value, str) and NAME.fullmatch(value) and not RESERVED.fullmatch(value),
            'Invalid marketplace or plugin identifier')
    return value


def relative(value):
    require(isinstance(value, str) and value and '\\' not in value and ':' not in value
            and not value.startswith('/') and not any(ord(c) < 32 or ord(c) == 127
                                                     or 0xD800 <= ord(c) <= 0xDFFF for c in value),
            'Invalid relative path')
    parts = value.split('/')
    require(all(p not in ('', '.', '..') for p in parts), 'Path must stay inside its directory')
    for part in parts:
        require(not WINDOWS_INVALID.search(part) and not part.endswith(('.', ' '))
                and len(part.encode('utf-16-le')) // 2 <= 255
                and not WINDOWS_DEVICE.fullmatch(part.split('.', 1)[0].rstrip(' ').casefold()),
                'Resource path is not portable to Windows')
    require(not any(p.casefold() in FORBIDDEN or p.casefold().startswith('.env.') for p in parts),
            'Private state is not an installable resource')
    return value


def plain(root, name):
    target = root
    for part in relative(name).split('/'):
        target = target / part
        require(not target.is_symlink(), 'Symbolic links are not permitted: ' + name)
    return target


def pairs(items):
    result = {}
    for key, value in items:
        require(key not in result, 'Duplicate JSON key: ' + key)
        result[key] = value
    return result


def decode_json(data):
    try:
        return json.loads(data, object_pairs_hook=pairs)
    except (UnicodeError, json.JSONDecodeError) as error:
        raise MarketError('Invalid UTF-8 JSON') from error


def read_json(root, name):
    return decode_json(plain(root, name).read_bytes())


def encoded(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + '\n').encode('utf-8')


def portable_paths(paths):
    spellings = {}
    all_files = set(paths)
    for name in paths:
        relative(name)
        parts = name.split('/')
        for count in range(1, len(parts) + 1):
            prefix = '/'.join(parts[:count])
            folded = prefix.casefold()
            require(folded not in spellings or spellings[folded] == prefix,
                    'Case-colliding resource path: ' + name)
            spellings[folded] = prefix
            require(count == len(parts) or prefix not in all_files,
                    'Resource path conflicts with a file: ' + name)


def source(value):
    require(isinstance(value, dict) and set(value) == {'repository', 'commit', 'path'}, 'Invalid source declaration')
    require(isinstance(value['repository'], str) and REPO.fullmatch(value['repository'])
            and all(p not in ('.', '..') for p in value['repository'].split('/')), 'Invalid GitHub repository')
    require(isinstance(value['commit'], str) and HEX40.fullmatch(value['commit']), 'Source must pin a full commit SHA')
    relative(value['path'])


def registry(root):
    value = read_json(root, 'registry.json')
    require(isinstance(value, dict) and value.get('schemaVersion') == 1, 'Unsupported registry schema')
    safe_name(value.get('marketplaceName'))
    require(value['marketplaceName'] != 'builtin', 'The community source cannot replace builtin')
    require(isinstance(value.get('plugins'), list), 'plugins must be an array')
    seen = set()
    for item in value['plugins']:
        require(isinstance(item, dict), 'Invalid registry entry')
        ident = safe_name(item.get('id'))
        require(ident not in seen, 'Duplicate plugin: ' + ident)
        seen.add(ident)
        require(isinstance(item.get('description'), str) and item['description'].strip(), 'Description is required')
        require(isinstance(item.get('license'), str) and item['license'].strip(), 'License attribution is required')
        source(item.get('source'))
        relative(item.get('readme'))
        require(plain(root, item['readme']).is_file(), 'Missing reviewed plugin guide: ' + ident)
    return value


def lockfile(root):
    value = read_json(root, 'registry.lock.json')
    require(isinstance(value, dict) and value.get('schemaVersion') == 1
            and isinstance(value.get('plugins'), list), 'Unsupported lock schema')
    seen = set()
    for item in value['plugins']:
        require(isinstance(item, dict), 'Invalid lock entry')
        ident = safe_name(item.get('id'))
        require(ident not in seen, 'Duplicate locked plugin: ' + ident)
        seen.add(ident)
        source(item.get('source'))
        rows = item.get('files')
        require(isinstance(rows, list) and 0 < len(rows) <= MAX_FILES, 'Invalid locked file inventory')
        paths = set()
        total = 0
        for row in rows:
            require(isinstance(row, dict), 'Invalid locked file')
            name = relative(row.get('path'))
            require(name.casefold() not in paths, 'Duplicate or case-colliding resource: ' + name)
            paths.add(name.casefold())
            require(isinstance(row.get('gitBlobSha'), str) and HEX40.fullmatch(row['gitBlobSha']), 'Invalid Git blob SHA')
            require(isinstance(row.get('sha256'), str) and HEX64.fullmatch(row['sha256']), 'Invalid SHA256')
            require(type(row.get('size')) is int and 0 <= row['size'] <= MAX_FILE, 'Invalid resource size')
            require(row.get('mode', '100644') in ('100644', '100755'), 'Invalid resource mode')
            total += row['size']
        require(total <= MAX_TOTAL, 'Plugin exceeds the resource size limit')
        portable_paths([row['path'] for row in rows])
    return value


def native_manifest(config):
    return {'name': config['marketplaceName'], 'plugins': [
        {'name': p['id'], 'source': './plugins/' + p['id'], 'description': p['description']}
        for p in sorted(config['plugins'], key=lambda p: p['id'])]}


def git_blob(data):
    return hashlib.sha1(b'blob ' + str(len(data)).encode() + b'\0' + data).hexdigest()


def record(name, data, mode='100644'):
    """Describe one vendored file.

    `mode` is only recorded for executables. Ordinary files keep the historical
    four-field shape so existing locks stay byte-identical, and an absent mode
    is treated as 100644 everywhere else.
    """
    row = {'path': name, 'gitBlobSha': git_blob(data), 'sha256': hashlib.sha256(data).hexdigest(),
           'size': len(data)}
    if source_mode(mode) == '100755':
        row['mode'] = '100755'
    return row


def source_mode(mode):
    """Normalize a Git tree mode to the two states we track."""
    require(mode in ('100644', '100755'), 'Unsupported Git blob mode: ' + repr(mode))
    return mode


def executable_paths(rows):
    """Paths a lock records as executable."""
    return {row['path'] for row in rows if row.get('mode') == '100755'}


def index_modes(root, names):
    """Read the executable bit Git currently records for the given paths.

    Returns None when `root` is not a Git work tree (offline fixtures, tests,
    an exported tarball). Callers treat None as "modes are not verifiable here"
    instead of failing: the file bytes are still fully hash-verified.

    On Windows Git defaults to core.fileMode=false, where `chmod` on a working
    copy file does not change what Git stores. The only reliable signal is the
    index itself, so compare against `git ls-files -s` rather than st_mode.
    """
    entries = index_entries(root, names)
    return None if entries is None else {path: entry['mode'] for path, entry in entries.items()}


def index_entries(root, names):
    """Read mode **and blob** Git records for the given paths.

    The blob matters: `git update-index --chmod` refreshes the entry from the
    working copy, so it silently replaces the staged content. Rollback has to put
    back both halves, which means knowing the blob each path had before.

    Returns None when `root` is not a Git work tree.
    """
    probe = subprocess.run(
        ['git', '-C', str(root), 'rev-parse', '--show-toplevel'],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False, text=True, encoding='utf-8')
    if probe.returncode != 0:
        return None
    # `git -C <dir>` walks upward, so a plain directory nested inside some other
    # repository would resolve to that outer repo. Only accept the directory that
    # is itself the repository root: staging paths of a temp fixture into an
    # unrelated repository is never what a caller wants.
    try:
        toplevel = Path(probe.stdout.strip()).resolve()
    except OSError:
        return None
    if toplevel != Path(root).resolve():
        return None
    # A work tree needs `.git` of its own; a submodule-like nesting resolves
    # differently and is not a market checkout either.
    require((Path(root) / '.git').exists() or (Path(root) / '.git').is_file(),
            'Git root reported without a .git entry')
    result = subprocess.run(
        ['git', '-C', str(root), 'ls-files', '-s', '-z', '--', *sorted(names)],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False, text=True, encoding='utf-8')
    require(result.returncode == 0, 'Unable to read Git index modes')
    entries = {}
    # `-z` keeps paths verbatim: without it Git quotes non-ASCII paths
    # (`"plugins/\350\204\232..."`), and Chinese paths would never match.
    for entry in result.stdout.split('\0'):
        if not entry:
            continue
        parts = entry.split(None, 3)
        require(len(parts) == 4, 'Unexpected git ls-files output')
        entries[parts[3].strip()] = {'mode': parts[0], 'sha': parts[1]}
    return entries


def conflicted_paths(root, names):
    """Return the subset of `names` that has unresolved merge stages.

    A conflicted path has two or three index records (stages 1, 2 and 3) instead
    of one. Treating it like an ordinary path loses the conflict: the rewrite
    writes a single stage-0 entry, so ``git status`` reports the file as clean
    and the user cannot tell a merge was ever in progress. Checks are therefore
    made before any write.

    Returns an empty list outside a Git work tree, matching :func:`index_entries`.
    """
    wanted = set(names)
    if index_entries(root, wanted or {'__probe__': '100644'}) is None:
        return []
    # `ls-files -u` lists only unmerged records, so this stays cheap even in a
    # large checkout.
    result = subprocess.run(
        ['git', '-C', str(root), 'ls-files', '-u', '-z', '--', *sorted(wanted)],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False, text=True, encoding='utf-8')
    found = []
    for entry in result.stdout.split('\0'):
        if not entry:
            continue
        parts = entry.split(None, 3)
        if len(parts) == 4:
            path = parts[3].strip()
            if path in wanted and path not in found:
                found.append(path)
    return sorted(found)


def set_index_entries(root, entries):
    """Write mode and blob together, without reading the working copy.

    ``git update-index --chmod`` is the obvious call and the wrong one: it
    refreshes the entry from the working copy, so it also replaces whatever was
    staged with the file's current bytes. ``--index-info`` writes exactly the
    mode and object id given here, which is what a rollback needs.

    The payload is NUL terminated (``-z``) because entry paths may contain
    spaces, commas, Chinese characters or a leading dash. ``--cacheinfo`` is not
    usable here: it refuses the ``--`` separator, so such paths cannot be passed
    safely.
    """
    require(entries, 'Empty index entry batch')
    payload = ''.join(
        f"{entry['mode']} {entry['sha']} 0\t{path}\0"
        for path, entry in sorted(entries.items())
    )
    result = subprocess.run(
        ['git', '-C', str(root), 'update-index', '-z', '--index-info'],
        input=payload, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        check=False, text=True, encoding='utf-8')
    require(result.returncode == 0, 'Unable to write Git index entries: ' + ', '.join(sorted(entries)))


def apply_index_modes(root, rows):
    """Make Git record the reviewed executable bit for every staged path.

    Returns ``{'previous': {path: {'mode', 'sha'}}, 'added': [path, ...],
    'worktree': {path: st_mode}}``:

    - ``previous`` keeps the mode *and* blob each path had, so a caller that
      fails later can restore the index with :func:`restore_index_modes`;
    - ``added`` lists paths this call introduced to the index (they had no
      entry before), so the caller can unstage them again on rollback;
    - ``worktree`` keeps the working-copy permission bits this call changed.

    Returns empty maps when nothing changed, or when `root` is not a Git work
    tree.
    """
    wanted = {row['path']: source_mode(row.get('mode', '100644')) for row in rows}
    require(wanted, 'Empty resource inventory')
    # An unresolved merge leaves up to three records per path (base, ours,
    # theirs). Rewriting such a path collapses it to one stage-0 entry and the
    # conflict cannot be restored, not even by the rollback below. Refuse
    # before touching the index: syncing on top of a half-merged checkout is
    # not something this command can undo.
    conflicted = conflicted_paths(root, wanted)
    require(not conflicted,
            'Unresolved Git conflicts in vendored resources, resolve them first: '
            + ', '.join(conflicted))
    present = index_entries(root, wanted)
    if present is None:
        # Not a Git work tree (offline fixtures, exported tarball): the lock
        # still records the modes, but there is no index to set them in.
        return {'previous': {}, 'added': [], 'worktree': {}}
    missing = sorted(path for path in wanted if path not in present)
    added = list(missing)
    previous = {}
    worktree = {}
    # Everything from staging onward is inside the rollback window: a failure
    # while reading the index back must not leave this call's staged files
    # behind as a phantom entry.
    try:
        if missing:
            # Untracked files carry no index entry yet; stage them by content
            # first. The reviewed bit is written below, never derived from the
            # working copy.
            result = subprocess.run(
                ['git', '-C', str(root), 'add', '--', *missing],
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False, text=True, encoding='utf-8')
            require(result.returncode == 0, 'Unable to stage vendored resources: ' + ', '.join(missing))
            present = index_entries(root, wanted)
            require(present is not None, 'Git index became unreadable after staging: ' + ', '.join(missing))
        changed = []
        for path, mode in sorted(wanted.items()):
            require(path in present, 'Staged resource missing from the Git index: ' + path)
            if present[path]['mode'] != mode:
                previous[path] = dict(present[path])
                changed.append(path)
        if changed:
            set_index_entries(root, {
                path: {'mode': wanted[path], 'sha': previous[path]['sha']} for path in changed
            })
            current = index_entries(root, wanted)
            require(current is not None and {p: e['mode'] for p, e in current.items()} == wanted,
                    'Git index modes still differ from the reviewed lock')
        # Also set the working-copy bit: on Linux/macOS Git derives the mode from
        # the file system, so a later plain `git add` would silently drop an
        # executable bit that only ever existed in the index. Windows has no
        # such bit (core.fileMode=false), so it is left alone there.
        if os.name != 'nt':
            for path in sorted(wanted):
                target = Path(root) / path
                if not target.exists() or target.is_symlink():
                    continue
                current_mode = target.stat().st_mode
                desired = (current_mode | 0o111) if wanted[path] == '100755' else (current_mode & ~0o111)
                if desired != current_mode:
                    worktree[path] = current_mode
                    os.chmod(target, desired)
    except Exception:
        # A partially applied batch must not be left behind.
        restore_index_modes(root, {'previous': previous, 'added': added, 'worktree': worktree})
        raise
    return {'previous': previous, 'added': added, 'worktree': worktree}


def restore_index_modes(root, restore):
    """Undo an :func:`apply_index_modes` call.

    Every half matters:

    - modes are put back to their previous values, so a half-updated index does
      not keep claiming executable bits for files that were rolled back;
    - the previous blobs go back with them, because the entry is rewritten as a
      whole and a half-restored index would otherwise keep the rolled-back
      content staged;
    - working-copy permission bits return to what they were;
    - paths this call newly staged are unstaged again, so a failed sync does not
      leave a phantom entry for a file that no longer exists.

    Errors are raised rather than swallowed: a half-restored index must be
    visible, not silent.
    """
    previous = dict(restore.get('previous') or {})
    added = list(restore.get('added') or [])
    worktree = dict(restore.get('worktree') or {})
    if not previous and not added and not worktree:
        return []
    require(index_entries(root, previous or {'__probe__': '100644'}) is not None,
            'Cannot restore Git index modes outside a Git work tree')
    if previous:
        set_index_entries(root, {path: dict(entry) for path, entry in previous.items()})
        current = index_entries(root, previous)
        require(current == previous, 'Git index entries were not fully restored')
    if added:
        # Drop only the index entry; the working copy is untouched (rollback
        # restores the files themselves from their backups).
        #
        # `git rm --cached` refuses this and says so: "staged content different
        # from both the file and the HEAD". That is exactly the state after a
        # failed sync — the entry points at the staged bytes, while the working
        # copy (and HEAD) hold something else. On Linux core.fileMode=true adds a
        # second trigger: the restored 644 entry differs from a 755 file. Neither
        # is an error for a rollback, so use the index-only primitive.
        payload = ''.join(f'{path}\0' for path in sorted(added))
        result = subprocess.run(
            ['git', '-C', str(root), 'update-index', '--force-remove', '-z', '--stdin'],
            input=payload, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            check=False, text=True, encoding='utf-8')
        require(result.returncode == 0, 'Unable to unstage rolled-back resources: ' + ', '.join(sorted(added)))
    for path, mode in sorted(worktree.items()):
        target = Path(root) / path
        if target.exists():
            os.chmod(target, mode)
    return sorted(previous) + sorted(added) + sorted(worktree)


def inventory(directory):
    require(directory.is_dir() and not directory.is_symlink(), 'Resource directory is missing or linked')
    files = {}
    def unreadable(error):
        raise error
    for current, directories, names in os.walk(directory, followlinks=False, onerror=unreadable):
        for name in directories + names:
            path = Path(current) / name
            require(not path.is_symlink(), 'Symbolic links are not permitted')
        for name in names:
            path = Path(current) / name
            require(stat.S_ISREG(path.stat().st_mode), 'Only regular resource files are permitted')
            rel = relative(path.relative_to(directory).as_posix())
            require(path.stat().st_size <= MAX_FILE, 'Resource exceeds the file size limit')
            files[rel] = path.read_bytes()
            require(len(files) <= MAX_FILES and sum(map(len, files.values())) <= MAX_TOTAL, 'Plugin exceeds the resource limit')
    portable_paths(files)
    return files


def verify_locked(files, rows):
    require(set(files) == {r['path'] for r in rows}, 'Resource inventory differs from the reviewed lock')
    for row in rows:
        require(record(row['path'], files[row['path']], row.get('mode', '100644')) == row,
                'Resource hash mismatch: ' + row['path'])


def plugin_classification(files):
    data = files.get('dfsc.plugin.json')
    if data is None:
        return
    require(len(data) <= MAX_PRESENTATION, 'Desktop presentation exceeds the 64 KiB limit')
    try:
        value = decode_json(data.decode('utf-8'))
    except UnicodeError:
        raise MarketError('Desktop presentation must be UTF-8 JSON') from None
    require(isinstance(value, dict) and type(value.get('schemaVersion')) in (int, float)
            and value['schemaVersion'] == 1, 'Unsupported Desktop presentation schema')
    for key, limit in (('categories', 3), ('keywords', 5)):
        if key not in value:
            continue
        terms = value[key]
        require(isinstance(terms, list) and len(terms) <= limit, key + ' must be a bounded array')
        seen = set()
        for term in terms:
            # Match host String.trim and UTF-16 limits without changing the author bytes.
            require(isinstance(term, str) and term.strip(JS_TRIM)
                    and len(term.encode('utf-16-le', errors='surrogatepass')) // 2 <= 48
                    and not any(ord(c) < 32 for c in term), 'Invalid ' + key + ' term')
            normalized = term.strip(JS_TRIM)
            require(normalized not in seen, 'Duplicate ' + key + ' term')
            seen.add(normalized)
            if key == 'categories':
                require(normalized in COMMUNITY_CATEGORIES,
                        'Unknown community category; request a taxonomy review')
    if 'desktop' in value:
        plugin_desktop(value['desktop'], files)


def desktop_text(value, limit=160):
    require(isinstance(value, str) and value.strip(JS_TRIM)
            and len(value.encode('utf-16-le', errors='surrogatepass')) // 2 <= limit
            and not any(ord(c) < 32 for c in value), 'Invalid Desktop entry text')
    return value.strip(JS_TRIM)


def desktop_path(value):
    path = relative(value)
    require(len(path.encode('utf-16-le')) // 2 <= 256 and '#' not in path,
            'Invalid Desktop resource path')
    return path


def plugin_desktop(value, files):
    require(isinstance(value, dict), 'Desktop entry must be an object')
    require(not set(value) - {'title', 'surface', 'symbol', 'icon', 'defaultPage', 'pages', 'connection'},
            'Unsupported Desktop entry field')
    desktop_text(value.get('title'))
    require(value.get('surface') in ('main-view', 'side-panel', 'window'),
            'Unsupported Desktop entry surface')
    if 'symbol' in value:
        require(value['symbol'] in ('plug', 'bot', 'book', 'wrench', 'sparkles'),
                'Unsupported Desktop entry symbol')
    pages = value.get('pages')
    require(isinstance(pages, list) and 1 <= len(pages) <= 8,
            'Desktop entry requires one to eight pages')
    ids = set()
    for page in pages:
        require(isinstance(page, dict) and set(page) == {'id', 'title', 'document'},
                'Invalid Desktop entry page')
        ident = page['id']
        require(isinstance(ident, str) and len(ident) <= 64
                and re.fullmatch(r'[a-z][a-z0-9]*(?:-[a-z0-9]+)*', ident)
                and ident not in ids, 'Invalid or duplicate Desktop page identifier')
        ids.add(ident)
        desktop_text(page['title'])
        document = desktop_path(page['document'])
        require(document.lower().endswith('.md') and document in files,
                'Missing local Desktop page document')
        require(len(files[document]) <= 256 * 1024, 'Desktop page document exceeds the size limit')
        try:
            files[document].decode('utf-8')
        except UnicodeError:
            raise MarketError('Desktop page document must be UTF-8') from None
    if 'defaultPage' in value:
        require(isinstance(value['defaultPage'], str) and value['defaultPage'] in ids,
                'Desktop default page must exist')
    if 'connection' in value:
        connection = value['connection']
        require(isinstance(connection, dict) and not set(connection) - {'protocol', 'guides'}
                and connection.get('protocol') == 'agent-bridge-v1'
                and value['surface'] == 'main-view' and 'connection' not in ids,
                'Unsupported read-only Desktop connection declaration')
        if 'guides' in connection:
            guides = connection['guides']
            require(isinstance(guides, dict)
                    and not set(guides) - {'setup', 'firstTask', 'troubleshooting'}
                    and all(isinstance(ident, str) and ident in ids for ident in guides.values()),
                    'Desktop connection guides must reference declared local pages')
    if 'icon' in value:
        icon = value['icon']
        require(isinstance(icon, dict) and set(icon) <= {'light', 'dark'} and 'light' in icon,
                'Invalid Desktop entry icon')
        for path in icon.values():
            name = desktop_path(path)
            require(re.search(r'\.(?:png|jpe?g|webp|ico)$', name, re.IGNORECASE),
                    'Unsupported Desktop entry icon extension')
            require(name in files and len(files[name]) <= 128 * 1024,
                    'Missing or oversized Desktop entry icon')
            data = files[name]
            png = data.startswith(b'\x89PNG\r\n\x1a\n')
            jpeg = data.startswith(b'\xff\xd8')
            webp = data[:4] == b'RIFF' and data[8:12] == b'WEBP'
            ico = data[:4] == b'\x00\x00\x01\x00'
            require(png or jpeg or webp or ico, 'Unsupported Desktop entry icon image')
            if png:
                require(len(data) >= 24 and 0 < int.from_bytes(data[16:20], 'big') <= 512
                        and 0 < int.from_bytes(data[20:24], 'big') <= 512,
                        'Desktop entry icon dimensions exceed the size limit')


def plugin_manifest(files, ident):
    # Run after the reviewed README overlay as well as on the upstream inventory.
    portable_paths(files)
    require('step.plugin.json' in files, 'Missing step.plugin.json: ' + ident)
    require(len(files['step.plugin.json']) <= MAX_MANIFEST, 'Plugin manifest exceeds the native parser limit')
    manifest = decode_json(files['step.plugin.json'])
    require(isinstance(manifest, dict) and manifest.get('id') == ident, 'Plugin manifest id differs from the registry')
    for key in ('name', 'description'):
        require(key not in manifest or isinstance(manifest[key], str), key + ' must be a string')
    version = manifest.get('version')
    require(isinstance(version, str) and re.fullmatch(r'\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?', version), 'A version is required')
    # The desktop does not execute plugin entry points or provision external runtimes.
    require(not any(key in manifest for key in ('entry', 'provision')), 'Executable entries and provisioning are not supported by this marketplace')
    for key in ('skills', 'commands', 'agents'):
        values = manifest.get(key, [])
        require(isinstance(values, list), key + ' must be an array')
        checked = set()
        for value in values:
            path = relative(value)
            require(path not in checked, 'Duplicate resource declaration')
            checked.add(path)
            require(path in files or any(name.startswith(path + '/') for name in files), 'Missing declared ' + key + ': ' + path)
    icon = manifest.get('icon')
    if icon is not None:
        require(relative(icon) in files, 'Missing icon')
    mcp = manifest.get('mcpServers')
    if isinstance(mcp, str):
        path = relative(mcp)
        require(path in files and isinstance(decode_json(files[path]), dict), 'Missing or invalid MCP declaration')
    elif 'mcpServers' in manifest:
        require(isinstance(mcp, dict), 'MCP declarations must be an object or resource path')
    plugin_classification(files)
    return manifest


def validate(root):
    root = Path(root).resolve()
    config, locked = registry(root), lockfile(root)
    declarations = {p['id']: p for p in config['plugins']}
    locks = {p['id']: p for p in locked['plugins']}
    require(set(declarations) == set(locks), 'Registry and lock inventories differ')
    directory = plain(root, 'plugins')
    present = {p.name for p in directory.iterdir()} if directory.is_dir() else set()
    require(present == set(declarations), 'Vendored plugin inventory differs from the registry')
    for ident, item in declarations.items():
        locked_item = locks[ident]
        require(locked_item['source'] == item['source'], 'Locked source differs: ' + ident)
        files = inventory(plain(root, 'plugins/' + ident))
        guide = plain(root, item['readme']).read_bytes()
        require(guide.strip() and files.get('README.md') == guide, 'Vendored README differs from its reviewed guide')
        expected = {r['path'] for r in locked_item['files']} | {'README.md'}
        require(set(files) == expected, 'Unexpected or missing vendored resource: ' + ident)
        for row in locked_item['files']:
            if row['path'] != 'README.md':
                require(record(row['path'], files[row['path']], row.get('mode', '100644')) == row,
                        'Vendored resource drift: ' + row['path'])
        plugin_manifest(files, ident)
    # The executable bit is part of the reviewed package: a vendored plugin must
    # carry exactly the modes its lock records, not whatever the copy defaulted to.
    for ident in declarations:
        rows = [row for row in locks[ident]['files'] if row['path'] != 'README.md']
        if not rows:
            continue
        wanted = {'plugins/' + ident + '/' + row['path']: row.get('mode', '100644') for row in rows}
        modes = index_modes(root, wanted)
        if modes is None:
            continue  # not a Git work tree: executable bits are not verifiable here
        for path, mode in sorted(wanted.items()):
            require(modes.get(path) == mode,
                    'Vendored executable bit differs from the reviewed lock: ' + path)
    require(read_json(root, '.step-plugin/marketplace.json') == native_manifest(config), 'Native marketplace manifest is out of date')
    return {'valid': True, 'marketplace': config['marketplaceName'], 'plugins': sorted(declarations)}


class ApiRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        target = urllib.parse.urlparse(newurl)
        require(target.scheme == 'https' and target.hostname == 'api.github.com'
                and target.port in (None, 443) and not target.username and not target.password,
                'GitHub API redirected outside its origin')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def github_json(endpoint):
    headers = {'Accept': 'application/vnd.github+json', 'User-Agent': 'dfsc-community-marketplace'}
    token = os.environ.get('GH_TOKEN') or os.environ.get('GITHUB_TOKEN')
    if token:
        # http.client includes invalid header values in some ValueError messages.
        # Reject before constructing headers, and never propagate transport text.
        require(len(token) <= 4096 and not any(ord(c) < 33 or ord(c) == 127 for c in token),
                'GitHub authentication token contains invalid characters')
        headers['Authorization'] = 'Bearer ' + token
    try:
        request = urllib.request.Request('https://api.github.com/' + endpoint, headers=headers)
        with urllib.request.build_opener(ApiRedirect()).open(request, timeout=30) as response:
            data = response.read(16 * 1024 * 1024 + 1)
        require(len(data) <= 16 * 1024 * 1024, 'GitHub API response exceeds the size limit')
        value = decode_json(data)
        require(isinstance(value, dict), 'GitHub API returned an unexpected JSON value')
        return value
    except urllib.error.HTTPError as error:
        raise MarketError('GitHub API returned HTTP %s; private sources require an authorized GH_TOKEN or GITHUB_TOKEN' % error.code) from None
    except (OSError, ValueError, TypeError, http.client.HTTPException):
        raise MarketError('GitHub API request failed; check its response, network and authentication') from None


def fetch_source(item, fetch=github_json):
    src = item['source']
    prefix = 'repos/' + src['repository'] + '/git/'
    commit = fetch(prefix + 'commits/' + src['commit'])
    require(isinstance(commit, dict) and commit.get('sha') == src['commit'], 'GitHub returned a different source commit')
    tree_ref = commit.get('tree')
    require(isinstance(tree_ref, dict), 'Missing source tree')
    tree_sha = tree_ref.get('sha')
    require(isinstance(tree_sha, str) and HEX40.fullmatch(tree_sha), 'Missing source tree')
    tree = fetch(prefix + 'trees/' + tree_sha + '?recursive=1')
    require(isinstance(tree, dict) and tree.get('sha') == tree_sha and tree.get('truncated') is False
            and isinstance(tree.get('tree'), list), 'Incomplete GitHub source tree')
    files = {}
    modes = {}
    base = src['path'] + '/'
    for entry in tree['tree']:
        require(isinstance(entry, dict), 'Invalid GitHub tree entry')
        path = entry.get('path')
        require(isinstance(path, str) and path, 'Invalid GitHub tree path')
        if not path.startswith(base):
            continue
        if entry.get('type') == 'tree':
            relative(path[len(base):])
            continue
        name = relative(path[len(base):])
        mode = source_mode(entry.get('mode'))
        require(entry.get('type') == 'blob', 'Source contains a link or unsupported Git object')
        require(name.casefold() not in {p.casefold() for p in files}, 'Duplicate or case-colliding source file')
        sha = entry.get('sha')
        require(isinstance(sha, str) and HEX40.fullmatch(sha), 'Invalid source blob SHA')
        require(type(entry.get('size')) is int and 0 <= entry['size'] <= MAX_FILE, 'Source file exceeds the size limit')
        blob = fetch(prefix + 'blobs/' + sha)
        require(isinstance(blob, dict) and blob.get('sha') == sha
                and blob.get('encoding') == 'base64' and isinstance(blob.get('content'), str),
                'Invalid source blob response')
        try:
            data = base64.b64decode(''.join(blob['content'].split()), validate=True)
        except (ValueError, KeyError, TypeError):
            raise MarketError('Invalid base64 source blob') from None
        require(len(data) == entry['size'] and git_blob(data) == sha, 'Source Git blob hash mismatch')
        files[name] = data
        modes[name] = mode
        require(len(files) <= MAX_FILES and sum(map(len, files.values())) <= MAX_TOTAL, 'Source exceeds the plugin size limit')
    portable_paths(files)
    plugin_manifest(files, item['id'])
    return files, modes


def sync(root, ident=None, source_dir=None, fetch=github_json, retire=None):
    root = Path(root).resolve()
    config = registry(root)
    current = lockfile(root) if plain(root, 'registry.lock.json').exists() else {'schemaVersion': 1, 'plugins': []}
    locks = {p['id']: p for p in current['plugins']}
    if retire is not None:
        safe_name(retire)
        require(ident is None and source_dir is None, '--retire cannot be combined with synchronization options')
        require(any(p['id'] == retire for p in config['plugins']), 'Unknown plugin identifier')
        # Refuse to remove drifted or unreviewed resources before staging retirement.
        validate(root)
        config['plugins'] = [p for p in config['plugins'] if p['id'] != retire]
        del locks[retire]
        selected = []
    else:
        selected = [p for p in config['plugins'] if ident is None or p['id'] == ident]
        require(selected, 'Unknown plugin identifier')
        require(source_dir is None or len(selected) == 1 and ident is not None, '--source-dir requires one --plugin')
    prepared = {}
    # Complete acquisition and validation before changing any active package.
    for item in selected:
        name = item['id']
        if source_dir is not None:
            locked = locks.get(name)
            require(locked and locked['source'] == item['source'], 'Offline sync requires a matching reviewed source lock')
            files = inventory(Path(source_dir))
            verify_locked(files, locked['files'])
            modes = {row['path']: row.get('mode', '100644') for row in locked['files']}
        else:
            files, modes = fetch_source(item, fetch)
        locks[name] = {'id': name, 'source': copy.deepcopy(item['source']),
                       'files': [record(path, data, modes.get(path, '100644'))
                                 for path, data in sorted(files.items())]}
        files['README.md'] = plain(root, item['readme']).read_bytes()
        modes['README.md'] = '100644'
        plugin_manifest(files, name)
        prepared[name] = (files, modes)
    require(set(locks) == {p['id'] for p in config['plugins']}, 'Sync every newly added plugin together before publishing')
    result_lock = {'schemaVersion': 1, 'plugins': [locks[key] for key in sorted(locks)]}
    guard = root / '.community-sync.lock'
    try:
        descriptor = os.open(guard, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError:
        raise MarketError('Another synchronization is in progress; inspect .community-sync.lock') from None
    os.close(descriptor)
    try:
        with tempfile.TemporaryDirectory(prefix='.community-stage-', dir=root) as temporary:
            stage = Path(temporary)
            updates = []
            for name, (files, modes) in prepared.items():
                candidate = stage / 'new' / name
                candidate.mkdir(parents=True)
                for path, data in files.items():
                    target = candidate / path
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(data)
                updates.append((plain(root, 'plugins/' + name), candidate))
            metadata = [('registry.lock.json', encoded(result_lock)),
                        ('.step-plugin/marketplace.json', encoded(native_manifest(config)))]
            if retire is not None:
                updates.append((plain(root, 'plugins/' + retire), None))
                metadata.append(('registry.json', encoded(config)))
            for name, data in metadata:
                pending = stage / ('metadata-' + str(len(updates)))
                pending.write_bytes(data)
                updates.append((plain(root, name), pending))
            changed = []
            index_before = {'previous': {}, 'added': []}
            try:
                for index, (active, pending) in enumerate(updates):
                    active.parent.mkdir(parents=True, exist_ok=True)
                    backup = stage / ('backup-' + str(index))
                    had_previous = active.exists()
                    if had_previous:
                        active.replace(backup)
                    changed.append((active, backup, had_previous))
                    if pending is not None:
                        pending.replace(active)
                # Files are in place: record the reviewed executable bits in the
                # index before validating, so a Windows checkout (where chmod
                # cannot express the bit) still publishes the same package.
                rows = [{'path': 'plugins/' + name + '/' + path, 'mode': mode}
                        for name, (_, file_modes) in prepared.items()
                        for path, mode in file_modes.items()]
                if rows:
                    index_before = apply_index_modes(root, rows)
                outcome = validate(root)
            except Exception:
                # Roll the index back first: the files below are about to be
                # restored from their backups, so the index must not keep
                # claiming modes for a package that no longer exists.
                #
                # A failing index restore must not skip the file restore: that
                # would leave half-swapped packages behind while reporting only
                # the index error. Both failures are surfaced, index first.
                index_error = None
                try:
                    restore_index_modes(root, index_before)
                except Exception as error:  # noqa: BLE001 - surfaced below
                    index_error = error
                finally:
                    for active, backup, had_previous in reversed(changed):
                        if active.is_dir():
                            shutil.rmtree(active)
                        elif active.exists():
                            active.unlink()
                        if had_previous:
                            backup.replace(active)
                if index_error is not None:
                    raise MarketError(
                        'Synchronization failed and the Git index could not be restored '
                        f'({index_error}); the files themselves were restored from backup.'
                    ) from index_error
                raise
    finally:
        guard.unlink()
    return {**outcome, 'synchronized': sorted(prepared),
            **({'retired': [retire]} if retire is not None else {})}
