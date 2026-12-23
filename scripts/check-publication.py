#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow==13.0.0", "pypdf==7.4.2"]
# ///
"""Check Git objects, never the work tree. Only diagnostics from report() are public."""
import argparse
import hashlib
import io
import json
import logging
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import unicodedata
import warnings

from PIL import Image
from pypdf import PdfReader

PRIVATE = Path.home() / '.config/kemiri-assistant/private-strings.json'
KINDS = 'name email account home host tailnet serial employer place coordinates phone github'.split()
SECRET = re.compile(r'''(?imx)
    -----BEGIN\ (?:[A-Z0-9]+\ )*PRIVATE\ KEY-----
    | (?:gh[pousr]_|github_pat_|sk-(?:proj-)?|xox[baprs]-|glpat-|AIza)[\w-]{20,}
    | (?:AKIA|ASIA)[A-Z0-9]{16}\b
    | \bBearer\s+[a-z0-9._~+/-]{24,}
    | ://[\w.%+-]+:[^\s/@]{6,}@
    | ^[ \t]*(?:export\s+)?[\w-]*(?:password|passwd|secret|access[_-]?key|api[_-]?key|token)\s*=\s*[a-z0-9+/_~.=-]{16,}$
    | (?:password|passwd|secret|access[_-]?key|api[_-]?key|token)["']?\s*[:=]\s*(?:["'][a-z0-9+/_~.=-]{16,}|(?=[a-z0-9+/_~.=-]*\d)[a-z0-9+/_~.=-]{16,})
''')


def git(*args):
    return subprocess.check_output(['git', '--no-replace-objects', *args], stderr=subprocess.DEVNULL)


# Reviewed lines, not whole files. Any edit requires another review.
PUBLIC_LINES = {
    'web/.env.test': 'a9adf7e27dd754ba4503ee9a7b30cdc8a6f48ad085ace3c93d7cc6a5bbb95470',  # synthetic test secret
}


# Only the reviewed public name + GitHub no-reply address, only as the
# complete identity of an author or committer. Never exempt messages or files.
PUBLIC_IDENTITY = 'fb87dc05b6b0b8bbdd0ca3bdbfa0f531da72e9a7f2d10745919a454f241e4bc2'


def public_identity(line):
    header = re.fullmatch(r'(?:author|committer) (.+ <[^<>]+>) [0-9]+ [+-][0-9]{4}', line)
    return header and hashlib.sha256(header[1].encode()).hexdigest() == PUBLIC_IDENTITY


def fold(text):
    return re.sub(r'[\u0300-\u036f]', '', unicodedata.normalize('NFD', text.casefold()))


def read_private(path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise ValueError()
    data = json.loads(path.read_text())
    if not data or not data.keys() <= set(KINDS) or not all(
        isinstance(values, list) and values and all(isinstance(s, str) and s.strip() for s in values)
        for values in data.values()
    ):
        raise ValueError()
    return data


def metadata(data, suffix):
    if data.startswith(b'%PDF-') or suffix == '.pdf':
        pdf = PdfReader(io.BytesIO(data), strict=True)
        yield str(pdf.metadata)
        for obj in [pdf.root_object, *pdf.pages]:
            if '/Metadata' in obj:
                yield obj['/Metadata'].get_data().decode(errors='replace')
    elif suffix in {".heic", ".heif", ".jxl"} or suffix in Image.registered_extensions() or data.startswith((
        b'\x89PNG', b'\xff\xd8', b'GIF8', b'II*\0', b'MM\0*', b'RIFF'
    )):
        with Image.open(io.BytesIO(data)) as image:
            for i in range(getattr(image, 'n_frames', 1)):
                image.seek(i)
                image.load()
                yield str(image.info)
                exif = image.getexif()
                yield str(dict(exif))
                for tag in (34665, 34853):
                    if tag in exif:
                        yield str(exif.get_ifd(tag))


class Check:
    def __init__(self, private):
        self.failed = False
        self.seen = set()
        self.entries = [(kind, fold(value)) for kind, values in private.items() for value in values]
        self.copyright = []
        self.accounts = []
        for kind, value in self.entries:
            if kind == 'name' and ' ' in value:
                self.copyright.append(r'\bcopyright\s+(?:(?:©|\(c\))\s+)?\d{4}\s+' + re.escape(value) + r'\b')
            if kind == 'github':
                self.accounts.append(r'(?<![\w.-])github\.com/' + re.escape(value) + r'(?![\w-])')

    def matches(self, text, copyright=False, secret_text=None):
        if SECRET.search(text if secret_text is None else secret_text):
            yield 'likely secret'
        if not self.entries:
            return
        text = fold(text)
        for pattern in self.accounts + (self.copyright if copyright else []):
            text = re.sub(pattern, '', text)
        for kind, value in self.entries:
            if kind == 'phone':
                digits = re.sub(r'\D', '', value)
                if digits and re.search(r'[ .()-]*'.join(digits[-9:]), text):
                    yield kind
            elif value in text:
                yield kind

    def report(self, where, kinds):
        for kind in sorted(set(kinds)):
            self.failed = True
            print(f'{where}: {kind}', file=sys.stderr)

    def tree(self, rev):
        for row in git('ls-tree', '-rz', rev).split(b'\0')[:-1]:
            header, raw = row.split(b'\t', 1)
            _, kind, oid = header.split()
            if (oid, raw) in self.seen:
                continue
            self.seen.add((oid, raw))
            path = raw.decode(errors='replace')
            where = f'{rev[:10]} file {hashlib.sha256(raw).hexdigest()[:10]}'
            names = set(self.matches(path))
            if names:
                self.report(where + ' path', names)
            elif re.fullmatch(r'[\w./@+()-]+', path):
                where = f'{rev[:10]} {path}'
            if kind != b'blob':
                self.report(where, ['unscanned submodule'])
                continue
            data = git('cat-file', 'blob', oid)
            secret_text = None
            if path in PUBLIC_LINES:
                secret_text = b''.join(
                    line for line in data.splitlines(True)
                    if hashlib.sha256(line).hexdigest() != PUBLIC_LINES[path]
                ).decode(errors='replace')
            self.report(where, self.matches(data.decode(errors='replace'), copyright=True,
                                            secret_text=secret_text))
            if b'\0' in data:
                for encoding in ['utf-16le', 'utf-16be']:
                    self.report(where, self.matches(data.decode(encoding, errors='replace')))
            try:
                for field in metadata(data, Path(path).suffix.lower()):
                    self.report(where + ' metadata', self.matches(field))
            except Exception:
                self.report(where, ['unreadable metadata'])

    def history(self, tips):
        if git('rev-parse', '--is-shallow-repository').strip() != b'false':
            raise ValueError()
        for rev in git('rev-list', *tips).decode().splitlines():
            headers, _, message = git('cat-file', 'commit', rev).partition(b'\n\n')
            for line in headers.decode(errors='replace').splitlines():
                field = line.split(' ')[0] if line.startswith(('author ', 'committer ')) else 'header'
                if not public_identity(line):
                    self.report(f'{rev[:10]} {field}', self.matches(line))
            self.report(rev[:10] + ' message', self.matches(message.decode(errors='replace')))
            self.tree(rev)

    def push(self, lines):
        tips = []
        for line in lines:
            local, oid, remote, _ = line.split()
            self.report('ref name', self.matches(local + '\n' + remote))
            if not oid.strip('0'):
                continue
            while git('cat-file', '-t', oid).strip() == b'tag':
                tag = git('cat-file', 'tag', oid).decode(errors='replace')
                self.report('annotated tag', self.matches(tag))
                oid = tag.splitlines()[0].split()[1]
            if git('cat-file', '-t', oid).strip() != b'commit':
                raise ValueError()
            tips.append(oid)
        if tips:
            self.history(tips)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--private', action='store_true')
    parser.add_argument('--tree')
    parser.add_argument('--pre-push', action='store_true')
    args = parser.parse_args()
    try:
        private = read_private(PRIVATE) if args.private else {}
    except Exception:
        sys.exit('Publication blocked: missing, insecure or invalid private list.')
    check = Check(private)
    if args.pre_push:
        check.push(sys.stdin)
    elif args.tree:
        check.tree(git('rev-parse', '--verify', '--end-of-options', args.tree + '^{tree}').decode().strip())
    else:
        check.history(['HEAD'])
    return int(check.failed)


if __name__ == '__main__':
    logging.disable(logging.CRITICAL)
    warnings.simplefilter('ignore')
    try:
        sys.exit(main())
    except Exception:
        sys.exit('Publication blocked: cannot inspect all objects.')
