# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow==13.0.0", "pypdf==7.4.2"]
# ///
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

from PIL import Image, PngImagePlugin
from pypdf import PdfWriter


class Publication(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.env = dict(os.environ, HOME=temp.name, UV_CACHE_DIR=subprocess.check_output(
            ['uv', 'cache', 'dir'], text=True).strip(), GIT_CONFIG_NOSYSTEM='1')
        self.run_cmd('git', 'init', '-q')
        self.run_cmd('git', 'config', 'user.name', 'Test')
        self.run_cmd('git', 'config', 'user.email', 'test@example.org')
        self.private = self.root / '.config/kemiri-assistant/private-strings.json'
        self.private.parent.mkdir(parents=True)
        self.private.write_text(json.dumps({'place': ['Șerpești'], 'name': ['Sample Person'], 'github': ['FakeUser']}))
        self.private.chmod(0o600)
        self.script = Path(__file__).with_name('check-publication.py').resolve()
        self.file = self.root / 'test'
        self.file.write_text('clean')

    def run_cmd(self, *args, **kwargs):
        return subprocess.check_output(args, cwd=self.root, env=self.env, **kwargs).decode().strip()

    def commit(self, message='clean'):
        self.run_cmd('git', 'add', '-A', '--', '.', ':!.config', ':!.cache', ':!.local')
        self.run_cmd('git', 'commit', '-qm', message)
        return self.run_cmd('git', 'rev-parse', 'HEAD')

    def check(self, expected=None, *flags):
        result = subprocess.run([self.script, '--private', *flags], capture_output=True,
                                env=self.env, cwd=self.root, text=True)
        self.assertEqual(result.returncode, int(expected is not None), result.stderr)
        self.assertNotRegex(result.stdout + result.stderr, '(?i)[sșş]erpe[sșş]ti|FakeUser|Sample Person')
        if expected:
            self.assertIn(expected, result.stderr)

    def test_rename_and_deleted_ancestor(self):
        self.commit()
        self.file.rename(self.root / 'SERPESTI')
        self.commit()
        (self.root / 'SERPESTI').rename(self.file)
        self.commit()
        self.check('path: place')
        self.check(None, '--tree', 'HEAD')

    def test_message(self):
        self.commit('ŞeRpEşTi')
        self.check('message: place')

    def test_author_email(self):
        self.env['GIT_AUTHOR_EMAIL'] = 'serpesti@example.org'
        self.commit()
        self.check('author: place')

    def test_identity_exception_is_exact_and_header_only(self):
        import hashlib
        import runpy
        check = runpy.run_path(str(self.script))['public_identity']
        identity = 'Test <test@example.org>'
        check.__globals__['PUBLIC_IDENTITY'] = hashlib.sha256(identity.encode()).hexdigest()
        for field in ('author', 'committer'):
            self.assertTrue(check(f'{field} {identity} 123 +0200'))
            self.assertFalse(check(f'{field} Extra {identity} 123 +0200'))
            self.assertFalse(check(f'{field} {identity} 123 +0200 extra'))
        self.assertFalse(check(f'message {identity} 123 +0200'))

    def test_binary(self):
        self.file.write_bytes(b'\xff\0SeRpEsti\0')
        self.commit()
        self.check('place')

    def test_compressed_metadata(self):
        info = PngImagePlugin.PngInfo()
        info.add_itxt('Title', 'Șerpești', zip=True)
        Image.new('RGB', (1, 1)).save(self.file, format='PNG', pnginfo=info)
        self.commit()
        self.check('metadata: place')

    def test_pdf_metadata(self):
        pdf = PdfWriter()
        pdf.add_metadata({'/Title': 'Șerpești'})
        pdf.write(self.file.with_suffix('.pdf'))
        self.commit()
        self.check('metadata: place')

    def test_narrow_exceptions(self):
        self.file.write_text('Copyright (c) 2026 Sample Person\nhttps://github.com/FakeUser/repo')
        self.commit()
        self.check()
        self.file.write_text('Sample Person and FakeUser')
        self.commit()
        self.check('name')

    def test_secret(self):
        self.file.write_text('ghp_' + 'X' * 36)
        self.commit()
        self.check('likely secret')

    def test_install_and_hook(self):
        oid = self.commit('Serpesti')
        self.run_cmd('jj', 'git', 'init', '--colocate', stderr=subprocess.DEVNULL)
        scripts = self.root / 'scripts'
        scripts.mkdir()
        for name in ['check-publication.py', 'install-publication-guard']:
            shutil.copy(self.script.with_name(name), scripts)
        self.run_cmd('scripts/install-publication-guard')
        wrapper = self.root / Path(self.run_cmd('jj', 'config', 'get', 'git.executable-path'))
        hook = wrapper.with_name('pre-push')
        self.assertEqual(self.root / self.run_cmd('git', 'config', 'core.hooksPath'), hook.parent)
        for expected in [b'message: place', b'invalid private list']:
            result = subprocess.run([hook], input=f'refs/heads/main {oid} refs/heads/main {"0"*40}\n'.encode(),
                                    env=self.env, cwd=self.root, capture_output=True)
            self.assertEqual(result.returncode, 1)
            self.assertIn(expected, result.stderr)
            self.private.unlink(missing_ok=True)
        # Capture argv instead of invoking Git or contacting a remote.
        fake = scripts / 'git'
        fake.write_text('#!/bin/sh\nprintf "%s\\n" "$@"\n')
        fake.chmod(0o700)
        self.env['PATH'] = str(scripts) + ':' + self.env['PATH']
        args = self.run_cmd(wrapper, '--git-dir=.git', 'push', '--porcelain', '--no-verify', '--', 'origin')
        self.assertIn('--verify', args)
        self.assertNotIn('--no-verify', args)
        self.assertIn('core.hooksPath=' + str(hook.parent), args)


if __name__ == '__main__':
    unittest.main()
