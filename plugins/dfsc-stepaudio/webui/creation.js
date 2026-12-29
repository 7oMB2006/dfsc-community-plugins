// These wire constraints are shared by the browser, local service and MCP.
export const creationModels = { audio: "stepaudio-3-gen", music: "stepaudio-3-music" };
export const queryInterval = 5000;
export const maxAudioBytes = 16 * 1024 * 1024;

function fields(value, names) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !names.includes(key)))
    throw new Error("包含当前模式不支持的参数。");
}

function text(value, max, label) {
  if (typeof value !== "string" || !value.trim() || value.includes("\0") || value.length > max)
    throw new Error(`${label}不能为空，最多 ${max} 字符。`);
  return value.trim();
}

export function audioInput(args, broker) {
  fields(args, broker ? ["instruction"] : ["instruction", "roles", "scripts"]);
  const input = {};
  if (args.instruction !== undefined) input.instruction = text(args.instruction, 500, "场景描述");
  if (args.roles !== undefined) {
    if (!Array.isArray(args.roles) || !args.roles.length) throw new Error("请填写角色和声音描述。");
    const names = new Set();
    let size = 0;
    input.roles = args.roles.map(role => {
      fields(role, ["name", "description"]);
      const name = text(role.name, 500, "角色名"), description = text(role.description, 500, "声音描述");
      if (names.has(name)) throw new Error("角色名不能重复。");
      names.add(name);
      size += name.length + description.length;
      if (size > 500) throw new Error("角色名与声音描述合计最多 500 字符。");
      return { name, description };
    });
  }
  if (args.scripts !== undefined) {
    if (!Array.isArray(args.scripts) || !args.scripts.length) throw new Error("请填写台词或音效。");
    let size = 0;
    input.scripts = args.scripts.map(line => {
      fields(line, ["speaker", "text"]);
      const script = { text: text(line.text, 1000, "台词或音效") };
      if (line.speaker !== undefined) {
        script.speaker = text(line.speaker, 500, "角色名");
        if (!input.roles?.some(role => role.name === script.speaker)) throw new Error("台词角色未在角色表中定义。");
      }
      size += script.text.length + (script.speaker?.length ?? 0);
      if (size > 1000) throw new Error("台词、角色名与音效合计最多 1000 字符。");
      return script;
    });
  }
  if (!input.instruction && !input.scripts) throw new Error("请先填写场景描述或剧本。");
  return input;
}

export function musicInput(args) {
  fields(args, ["caption", "lyrics", "instrumental"]);
  const caption = text(args.caption, 1000, "音乐风格");
  if (args.instrumental !== undefined && typeof args.instrumental !== "boolean") throw new Error("音乐类型无效。");
  if (args.instrumental && args.lyrics !== undefined) throw new Error("纯音乐不能附带歌词。");
  return { caption, instrumental: args.instrumental ?? false,
    ...(args.lyrics !== undefined && { lyrics: text(args.lyrics, 6000, "歌词") }) };
}

export function isMp3(bytes) {
  return bytes.length >= 4 && bytes.length <= maxAudioBytes &&
    ((bytes[0] === 73 && bytes[1] === 68 && bytes[2] === 51) || (bytes[0] === 255 && (bytes[1] & 224) === 224));
}
