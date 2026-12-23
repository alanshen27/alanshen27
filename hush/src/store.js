// Session storage: one folder per session holding session.json and JPEG frames.
import fs from 'node:fs/promises';
import path from 'node:path';

const ID = /^[0-9a-f-]{36}$/;
const FILE = /^(\d{1,12}-(cam|screen)|strip|thumb)\.jpg$/;

export function createStore(root) {
  const dir = (id) => {
    if (!ID.test(id)) throw new Error('Invalid session id');
    return path.join(root, id);
  };
  const file = (id, name) => {
    if (!FILE.test(name)) throw new Error('Invalid file name');
    return path.join(dir(id), name);
  };

  return {
    async save(session) {
      await fs.mkdir(dir(session.id), { recursive: true });
      const target = path.join(dir(session.id), 'session.json');
      // Write then rename, so a crash can't leave a half-written file.
      await fs.writeFile(`${target}.tmp`, JSON.stringify(session));
      await fs.rename(`${target}.tmp`, target);
    },
    async list() {
      const ids = await fs.readdir(root).catch(() => []);
      const all = await Promise.all(
        ids.filter((id) => ID.test(id)).map((id) =>
          fs.readFile(path.join(root, id, 'session.json'), 'utf8').then(JSON.parse).catch(() => null)),
      );
      return all.filter(Boolean).sort((a, b) => b.startedAt - a.startedAt);
    },
    writeFile: (id, name, bytes) => fs.writeFile(file(id, name), bytes),
    readFile: (id, name) => fs.readFile(file(id, name)),
    async removeFiles(id, names) {
      await Promise.all(names.map((n) => fs.rm(file(id, n), { force: true })));
    },
    remove: (id) => fs.rm(dir(id), { recursive: true, force: true }),
  };
}
