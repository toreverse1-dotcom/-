"""Validate project versions and create release assets from the checked-out sources."""
import argparse
import hashlib
import json
import re
import shutil
import zipfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def version(project):
    if project == 'kuban':
        manifest = ROOT / '课伴' / 'extension' / 'manifest.json'
        value = json.loads(manifest.read_text(encoding='utf-8-sig'))['version']
    else:
        app = ROOT / 'Codex连接助手' / 'source' / 'App.cs'
        match = re.search(r'AssemblyVersion\("(\d+\.\d+\.\d+)\.0"\)', app.read_text(encoding='utf-8-sig'))
        if match is None:
            raise ValueError('App.cs AssemblyVersion must use major.minor.patch.0')
        value = match.group(1)
    if not re.fullmatch(r'(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)', value):
        raise ValueError(f'Invalid version: {value}')
    return value


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def course(output, value):
    project = ROOT / '课伴'
    archive = output / f'kuban-{value}.zip'
    sources = sorted((project / 'extension').rglob('*'))
    with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as bundle:
        for path in sources:
            if path.is_file():
                bundle.write(path, path.relative_to(project).as_posix())
        bundle.write(project / '安装与试用.md', '安装与试用.md')
    return [archive]


def assistant(output, value, executable):
    project = ROOT / 'Codex连接助手'
    binary = output / 'codex-connection-assistant.exe'
    shutil.copy2(executable, binary)
    files = {
        'Codex 连接助手.exe': binary,
        'Codex 断线排查与恢复说明.html': project / 'Codex 断线排查与恢复说明.html',
        '使用前必读.txt': project / '使用前必读.txt',
    }
    archive = output / f'codex-connection-assistant-{value}.zip'
    folder = f'Codex 连接助手 v{value}'
    checksums = '\r\n'.join(f'{sha256(path)}  {name}' for name, path in files.items()) + '\r\n'
    with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as bundle:
        for name, path in files.items():
            bundle.write(path, f'{folder}/{name}')
        bundle.writestr(f'{folder}/文件校验_SHA256.txt', checksums.encode('utf-8-sig'))
    return [binary, archive]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('project', choices=['kuban', 'codex-connection'])
    parser.add_argument('--version-only', action='store_true')
    parser.add_argument('--tag')
    parser.add_argument('--output', type=Path)
    parser.add_argument('--executable', type=Path)
    args = parser.parse_args()
    value = version(args.project)
    if args.tag and args.tag != f'{args.project}-v{value}':
        raise ValueError(f'Tag {args.tag} does not match {args.project}-v{value}')
    if args.version_only:
        print(value)
        return
    if args.output is None:
        parser.error('--output is required')
    args.output.mkdir(parents=True, exist_ok=True)
    if args.project == 'kuban':
        assets = course(args.output, value)
    else:
        if args.executable is None:
            parser.error('--executable is required for codex-connection')
        assets = assistant(args.output, value, args.executable)
    (args.output / 'SHA256SUMS.txt').write_text(''.join(f'{sha256(path)}  {path.name}\n' for path in assets), encoding='utf-8')
    for path in assets:
        if path.suffix == '.zip':
            with zipfile.ZipFile(path) as archive:
                if archive.testzip() is not None:
                    raise ValueError(f'Invalid archive: {path}')
    print(f'{args.project} {value}: {", ".join(path.name for path in assets)}')


if __name__ == '__main__':
    main()
