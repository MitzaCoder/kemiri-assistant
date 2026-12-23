// Run only at startup. The copy of the previous release lives outside tool grants.
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';

const [image, box] = process.argv.slice(2);
const state = dirname(box);
const previous = join(state, '.shipped');
const stat = path => lstatSync(path, { throwIfNoEntry: false });

// Compare whole skills, including added files and owner execute permission. Don't follow
// a link or open a device in a locally edited tree.
function same(local, shipped) {
    const a = stat(local);
    const b = stat(shipped);
    if (!a || !b) return !a && !b;
    if (a.isFile() && b.isFile()) {
        return a.size === b.size && (a.mode & 0o100) === (b.mode & 0o100) &&
            readFileSync(local).equals(readFileSync(shipped));
    }
    if (!a.isDirectory() || !b.isDirectory()) return false;
    const files = readdirSync(local);
    return files.length === readdirSync(shipped).length &&
        files.every(name => same(join(local, name), join(shipped, name)));
}

const skills = join(box, 'skills');
mkdirSync(skills, { recursive: true });
if (!stat(box).isDirectory() || !stat(skills).isDirectory()) throw Error('Expected real box and skill directories');
const names = root => stat(root) ? readdirSync(join(root, 'skills')) : [];
const managed = new Set([...names(previous), ...names(image)]);
let backup;
for (const path of ['AGENTS.md', ...Array.from(managed, name => join('skills', name))]) {
    const local = join(box, path);
    const old = join(previous, path);
    const incoming = join(image, path);
    // Keep edits active until the distribution changes this particular item.
    if (same(old, incoming) || same(local, incoming)) continue;
    if (!same(local, old)) {
        if (stat(local)) {
            backup ??= mkdtempSync(join(state, 'local-edits-'));
            const saved = join(backup, path);
            mkdirSync(dirname(saved), { recursive: true });
            renameSync(local, saved);
            console.warn(`Box update: saved local changes to ${saved}`);
        } else {
            console.warn(`Box update: restoring locally removed ${path}`);
        }
    } else if (stat(local)) {
        rmSync(local, { recursive: true });
    }
    if (stat(incoming)) cpSync(incoming, local, { recursive: true });
}

if (!same(previous, image)) {
    const next = mkdtempSync(join(state, '.shipped-'));
    cpSync(image, next, { recursive: true });
    rmSync(previous, { recursive: true, force: true });
    renameSync(next, previous);
}
