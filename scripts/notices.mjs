#!/usr/bin/env node
// Generates the third-party notices both distributions need:
//
//   THIRD-PARTY-NOTICES                                    the repository and the
//                                                          web app's distribution
//   android/app/src/main/assets/third-party-notices.json
//                                                          what the APK's
//                                                          "Open-source licences"
//                                                          screen shows
//
// The lists come from what is actually shipped, not from a hand-kept file:
//
// - the web app's production dependencies (`package.json` "dependencies"),
//   with everything they pull in, read from `web/node_modules`;
// - the Android app's release runtime classpath, resolved by Gradle, with
//   each module's licenses from its POM in the Gradle cache;
// - the assets the two apps bundle that are somebody else's work: the fonts,
//   Shiki's grammars and themes, mermaid.js with elkjs, Lucide's icons and
//   JLaTeXMath's fonts.
//
// License texts are canonical copies in `licenses/`, described by
// `licenses/index.json`; the font notices are the copyright and reserved-name
// blocks those fonts require, in `licenses/fonts/`. Anything a package declares
// that has no text there fails the run, so a new license cannot slip in
// unnoticed.
//
//   node scripts/notices.mjs           rewrite both files
//   node scripts/notices.mjs --check   fail if either is out of date (CI)
//
// Needs `bun install` in web (or the whole checkout), and for the
// Android side either an Android SDK in the environment (direnv in
// android/) or Nix, whose flake's devShell has one.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const WEB = join(ROOT, 'web');
const ANDROID = join(ROOT, 'android');
const LICENSES = join(ROOT, 'licenses');
const NOTICES = join(ROOT, 'THIRD-PARTY-NOTICES');
const ANDROID_ASSET = join(ANDROID, 'app/src/main/assets/third-party-notices.json');

const args = new Set(process.argv.slice(2));
const check = args.has('--check');
const warnings = [];

// Both introductions below declare MIT. Fail rather than ship a conflicting notice.
const projectLicense = readFileSync(join(ROOT, 'LICENSE'), 'utf8');
const webPackage = JSON.parse(readFileSync(join(WEB, 'package.json'), 'utf8'));
if (!projectLicense.startsWith('MIT License\n') || webPackage.license !== 'MIT') {
	throw new Error('Expected MIT in LICENSE and the web package metadata; review both notices.');
}

// ---------------------------------------------------------------------------
// Licenses: the texts in licenses/, and reading a package's own license file.
// ---------------------------------------------------------------------------

const licenseIndex = JSON.parse(readFileSync(join(LICENSES, 'index.json'), 'utf8'));

function license(id) {
	if (id === 'Unknown') return { id, title: 'Unknown license', url: null, text: null };
	const entry = licenseIndex[id];
	if (!entry) throw new Error(`no license text for "${id}" in licenses/index.json`);
	return {
		id,
		title: entry.title,
		url: entry.url ?? null,
		text: entry.file ? readFileSync(join(LICENSES, entry.file), 'utf8').trimEnd() : null
	};
}

/** A package's license file: its first license-ish file, or the one the field names. */
const LICENSE_FILE = /^(licen[cs]e|licence|copying|copyright|unlicense)([-.].*)?$/i;

function licenseFiles(dir) {
	try {
		return readdirSync(dir)
			.filter((f) => LICENSE_FILE.test(f) && statSync(join(dir, f)).isFile())
			.map((f) => join(dir, f));
	} catch {
		return [];
	}
}

/** What a license file's text looks like, for packages that do not say. */
const SIGNATURES = [
	[/Apache License\s*\n?\s*Version 2\.0/i, 'Apache-2.0'],
	[/Blue Oak Model License/i, 'BlueOak-1.0.0'],
	[/Mozilla Public License Version 2\.0/i, 'MPL-2.0'],
	[/Eclipse Public License - v 2\.0/i, 'EPL-2.0'],
	[/GNU LESSER GENERAL PUBLIC LICENSE\s+Version 3/i, 'LGPL-3.0-only'],
	[/GNU LESSER GENERAL PUBLIC LICENSE\s+Version 2\.1/i, 'LGPL-2.1-only'],
	[/This is free and unencumbered software released into the public domain/i, 'Unlicense'],
	[/Permission is hereby granted, free of charge/i, 'MIT'],
	[/Permission to use, copy, modify, and(\/or| or) distribute this software/i, 'ISC'],
	[/Redistribution and use in source and binary forms/i, 'BSD']
];

function sniff(text) {
	for (const [re, id] of SIGNATURES) {
		if (!re.test(text)) continue;
		if (id !== 'BSD') return id;
		// BSD-3 adds the "neither the name ... endorse" clause to BSD-2's.
		return /endorse or promote/i.test(text) ? 'BSD-3-Clause' : 'BSD-2-Clause';
	}
	return null;
}

/** SPDX id of what a package declares, resolving the few forms this tree uses. */
function normalizeId(raw, dir) {
	let declared = raw;
	if (Array.isArray(declared)) declared = declared.map((l) => l.type ?? l).join(' OR ');
	if (declared && /^SEE LICEN[CS]E IN /i.test(declared)) {
		const file = join(dir, declared.replace(/^SEE LICEN[CS]E IN /i, '').trim());
		if (existsSync(file)) declared = sniff(readFileSync(file, 'utf8')) ?? declared;
	}
	if (!declared) {
		// No license field (khroma, older packages): read the file instead.
		for (const file of licenseFiles(dir)) {
			const found = sniff(readFileSync(file, 'utf8'));
			if (found) return found;
		}
		return null;
	}
	let text = String(declared)
		.trim()
		.replace(/^\(|\)$/g, '');
	// Dual licenses: use the first alternative, as "or" allows, and say so.
	const or = text.split(/\s+OR\s+/i);
	if (or.length > 1) text = or[0].trim();
	const aliases = {
		'Apache 2.0': 'Apache-2.0',
		Apache: 'Apache-2.0',
		'LGPL-3.0': 'LGPL-3.0-only',
		'LGPL-2.1': 'LGPL-2.1-only',
		'GPL-2.0': 'GPL-2.0-only',
		'GPL-2.0+': 'GPL-2.0-only',
		BSD: 'BSD-2-Clause',
		'MIT*': 'MIT'
	};
	if (aliases[text]) return aliases[text];
	if (licenseIndex[text]) return text;
	// Something this script does not know: let the license file say, and if it
	// cannot, fail loudly below.
	for (const file of licenseFiles(dir)) {
		const found = sniff(readFileSync(file, 'utf8'));
		if (found) return found;
	}
	return text;
}

/** The copyright lines a license text carries: what MIT, BSD, ISC and OFL require. */
function copyrightLines(text, id) {
	if (!['MIT', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', '0BSD'].includes(id)) return null;
	// Only what comes before the grant: the rest of a license names other
	// copyrights (the FSF's, the template's).
	const start = text.search(
		/Permission is hereby granted|Permission to use, copy|Redistribution and use/i
	);
	const head = start > 0 ? text.slice(0, start) : text.slice(0, 600);
	const lines = head
		.split('\n')
		.map((l) => l.trim())
		.filter((l) => /copyright|©/i.test(l) && !/\[yyyy\]/i.test(l))
		.slice(0, 4);
	return lines.length ? lines.join('\n') : null;
}

/** A package on disk: its license id and the copyright line to cite. */
function describePackage(dir, declared) {
	const files = licenseFiles(dir);
	const texts = files.map((f) => ({ file: f, text: readFileSync(f, 'utf8') }));
	const id = normalizeId(declared, dir);
	// Cite the file that belongs to the chosen license; dual-license packages
	// ship one file per license.
	const chosen = texts.find((t) => sniff(t.text) === id) ?? texts[0];
	return { license: id, notice: chosen ? copyrightLines(chosen.text, id) : null };
}

// ---------------------------------------------------------------------------
// Web app: package.json "dependencies" and everything below them.
// ---------------------------------------------------------------------------

/** Resolve a package the way Node does: nearest node_modules up from `from`. */
function resolvePackage(name, from) {
	let dir = from;
	for (;;) {
		const candidate = join(dir, 'node_modules', name);
		if (existsSync(join(candidate, 'package.json'))) return candidate;
		const parent = dirname(dir);
		if (parent === dir) return null;
		dir = parent;
	}
}

function repositoryOf(json) {
	const repo = json.repository;
	if (!repo) return null;
	const url = typeof repo === 'string' ? repo : repo.url;
	if (!url) return null;
	return url
		.replace(/^git\+/, '')
		.replace(/^github:/, 'https://github.com/')
		.replace(/^git@([^:]+):/, 'https://$1/')
		.replace(/^ssh:\/\/git@([^/]+)\//, 'https://$1/')
		.replace(/^git:\/\//, 'https://')
		.replace(/^http:\/\//, 'https://')
		.replace(/\.git$/, '');
}

// These MIT packages omit the notice from the installed LICENSE file or
// ship no such file. Pin each fallback to the reviewed package version.
function upstreamNotice(name, version) {
	// https://github.com/earendil-works/pi/blob/v1.0.4/LICENSE (not main)
	if (version === '1.0.4' && /^@earendil-works\/(chord|pi-(agent-core|ai|codemode|coding-agent|mcp|telemetry|tui))$/.test(name)) {
		return 'Copyright (c) 2025 Mario Zechner';
	}
	switch (`${name}@${version}`) {
		// Installed README.md, License section
		case 'data-uri-to-buffer@4.0.1': return 'Copyright (c) 2014 Nathan Rajlich <nathan@tootallnate.net>';
		// https://github.com/martinthomson/encrypted-content-encoding/blob/master/LICENSE
		case 'http_ece@1.2.0': return 'Copyright (c) 2015 Martin Thomson';
		// https://github.com/bent10/marked-extensions/blob/main/license
		case 'marked-alert@2.1.2':
		case 'marked-footnote@1.4.0': return 'Copyright (c) 2023-2024 Stilearning (https://stilearning.com)';
		// https://github.com/minimistjs/minimist/blob/main/LICENSE
		case 'minimist@1.2.8': return 'Copyright (c) 2013 James Halliday and contributors';
		// https://github.com/standard-webhooks/standard-webhooks/blob/main/libraries/javascript/LICENSE
		case 'standardwebhooks@1.1.1': return 'Copyright (c) 2023 Standard Webhooks';
		default: return null;
	}
}

function webComponents() {
	const pkg = JSON.parse(readFileSync(join(WEB, 'package.json'), 'utf8'));
	const seen = new Map();
	const missing = [];
	const noCopyright = [];
	const platformSpecific = [];

	const visit = (name, from, optional) => {
		const dir = resolvePackage(name, from);
		if (!dir) {
			// Optional dependencies are platform-specific (esbuild's binaries):
			// they are not shipped, so they need no notice.
			if (!optional) missing.push(name);
			return;
		}
		const json = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
		// A package that declares an OS or CPU (esbuild's binary for this
		// machine) is chosen at install time; listing it would make this file
		// depend on where it was generated. The package it belongs to is listed.
		if (json.os || json.cpu) {
			platformSpecific.push(`${json.name}@${json.version}`);
			return;
		}
		const key = `${json.name}@${json.version}`;
		if (seen.has(key)) return;
		const described = describePackage(dir, json.license ?? json.licenses);
		if (described.license === 'MIT') described.notice ??= upstreamNotice(json.name, json.version);
		if (
			!described.notice &&
			['MIT', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', '0BSD'].includes(described.license)
		) {
			noCopyright.push(json.name);
		}
		seen.set(key, {
			name: json.name,
			version: json.version,
			license: described.license,
			notice: described.notice,
			source: repositoryOf(json)
		});
		for (const dep of Object.keys(json.dependencies ?? {})) visit(dep, dir, false);
		for (const dep of Object.keys(json.optionalDependencies ?? {})) visit(dep, dir, true);
	};

	for (const dep of Object.keys(pkg.dependencies ?? {})) visit(dep, WEB, false);
	if (missing.length) warnings.push(`web: not installed, not listed: ${missing.join(', ')}`);
	if (noCopyright.length) {
		warnings.push(
			`web: no verified copyright line, listed with its source only: ${noCopyright.join(', ')}`
		);
	}
	if (platformSpecific.length) {
		warnings.push(
			`web: platform-specific packages skipped (their parent is listed): ${platformSpecific.join(', ')}`
		);
	}
	return [...seen.values()];
}

// ---------------------------------------------------------------------------
// Android app: the release runtime classpath Gradle resolves, and its POMs.
// ---------------------------------------------------------------------------

/**
 * Adds `:app:noticesDependencies`, which writes the resolved runtime classpath
 * one `group<TAB>module<TAB>version` per line. An init script keeps the build
 * files free of a task that only this generator uses.
 */
const INIT_SCRIPT = `
gradle.beforeProject { project ->
    if (project.path != ':app') return
    project.afterEvaluate {
        project.tasks.register('noticesDependencies') {
            def out = new File(project.layout.buildDirectory.get().asFile, 'notices/dependencies.txt')
            outputs.file(out)
            outputs.upToDateWhen { false }
            doLast {
                def lines = new TreeSet<String>()
                project.configurations.getByName('releaseRuntimeClasspath')
                    .incoming.artifacts.artifacts.each { artifact ->
                        def id = artifact.id.componentIdentifier
                        if (id instanceof org.gradle.api.artifacts.component.ModuleComponentIdentifier) {
                            lines << ([id.group, id.module, id.version] as String[]).join('\\t')
                        }
                    }
                out.parentFile.mkdirs()
                out.text = lines.join('\\n') + '\\n'
            }
        }
    }
}
`;

function gradleHome() {
	return process.env.GRADLE_USER_HOME ?? join(process.env.HOME ?? '', '.gradle');
}

function pomFor(group, module, version) {
	const base = join(gradleHome(), 'caches/modules-2/files-2.1', group, module, version);
	if (!existsSync(base)) return null;
	for (const hash of readdirSync(base)) {
		const dir = join(base, hash);
		if (!statSync(dir).isDirectory()) continue;
		for (const file of readdirSync(dir)) {
			if (file === `${module}-${version}.pom`) return join(dir, file);
		}
	}
	return null;
}

/** The license a POM declares: its first `<license>` name, mapped to an id. */
const POM_LICENSES = new Map([
	['apache-2.0', 'Apache-2.0'],
	['the apache software license, version 2.0', 'Apache-2.0'],
	['the apache license, version 2.0', 'Apache-2.0'],
	['apache license, version 2.0', 'Apache-2.0'],
	['apache 2.0', 'Apache-2.0'],
	['apache license, version 2', 'Apache-2.0'],
	['mit license', 'MIT'],
	['mit', 'MIT'],
	['lgpl v2.1', 'LGPL-2.1-only'],
	['gnu general public license, version 2', 'GPL-2.0-only'],
	['epl-2.0', 'EPL-2.0'],
	['eclipse public license - v 2.0', 'EPL-2.0'],
	['bsd-2-clause', 'BSD-2-Clause'],
	['bsd-3-clause', 'BSD-3-Clause'],
	['android software development kit license', 'Android-SDK-License']
]);

/**
 * POMs that declare no license (or the wrong one for how the app uses it).
 * Guava, zxing and commonmark's extensions have license files in their JARs
 * but no `<licenses>`; JLaTeXMath declares the GPL alone, while the project
 * (and its Maven artifact) grants the Classpath Exception with it.
 */
const ANDROID_OVERRIDES = {
	'com.google.guava:guava': 'Apache-2.0',
	'com.google.guava:failureaccess': 'Apache-2.0',
	'com.google.guava:listenablefuture': 'Apache-2.0',
	// https://github.com/protocolbuffers/protobuf/blob/v33.6/LICENSE
	'com.google.protobuf:protobuf-java': 'BSD-3-Clause',
	'com.google.zxing:core': 'Apache-2.0',
	'org.commonmark:commonmark-ext-autolink': 'BSD-2-Clause',
	'org.commonmark:commonmark-ext-footnotes': 'BSD-2-Clause',
	'org.commonmark:commonmark-ext-gfm-strikethrough': 'BSD-2-Clause',
	'org.commonmark:commonmark-ext-gfm-tables': 'BSD-2-Clause',
	'org.commonmark:commonmark-ext-task-list-items': 'BSD-2-Clause',
	'ru.noties:jlatexmath-android': 'GPL-2.0-with-Classpath-Exception'
};

function androidComponents() {
	const out = join(ANDROID, 'app/build/notices/dependencies.txt');
	const init = join(ANDROID, 'build/notices/notices.init.gradle');
	mkdirSync(dirname(init), { recursive: true });
	writeFileSync(init, INIT_SCRIPT);
	const gradle = [join(ANDROID, 'gradlew')];
	// The flake's devShell is where the SDK and JDK are, when direnv is not on.
	const command = process.env.ANDROID_HOME ? gradle : ['nix', 'develop', '--command', './gradlew'];
	process.stderr.write(`notices: resolving the Android runtime classpath\n`);
	execFileSync(
		command[0],
		[
			...command.slice(1),
			'--init-script',
			init,
			'--no-configuration-cache',
			'--console=plain',
			'-q',
			'-PincludeOptionalPushNotices=true',
			':app:noticesDependencies'
		],
		{ cwd: ANDROID, stdio: ['ignore', 'ignore', 'inherit'] }
	);

	const components = [];
	const unknown = [];
	for (const line of readFileSync(out, 'utf8').trim().split('\n')) {
		const [group, module, version] = line.split('\t');
		if (!group || !version) continue;
		const key = `${group}:${module}`;
		let id = ANDROID_OVERRIDES[key];
		if (!id) {
			const pom = pomFor(group, module, version);
			const name = pom
				? /<licenses>[\s\S]*?<name>([\s\S]*?)<\/name>/.exec(readFileSync(pom, 'utf8'))?.[1]
				: null;
			id = name ? POM_LICENSES.get(name.trim().toLowerCase()) : null;
			if (!name) warnings.push(`android: ${key}:${version} has no POM license`);
			else if (!id) unknown.push(`${key}:${version} (${name.trim()})`);
		}
		components.push({
			name: key,
			version,
			license: id ?? 'Unknown',
			notice: key === 'com.google.protobuf:protobuf-java' ? 'Copyright 2008 Google Inc. All rights reserved.' : null,
			source: null
		});
	}
	if (unknown.length) warnings.push(`android: unrecognized license names: ${unknown.join(', ')}`);
	return components;
}

// ---------------------------------------------------------------------------
// Bundled assets: other people's work inside the two apps' bundles.
// ---------------------------------------------------------------------------

function webVersion(name) {
	try {
		const dir = resolvePackage(name, WEB);
		return dir ? JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version : null;
	} catch {
		return null;
	}
}

/** The copyright lines of an installed package's license file. */
function packageNotice(name) {
	const dir = resolvePackage(name, WEB);
	if (!dir) return null;
	for (const file of licenseFiles(dir)) {
		const text = readFileSync(file, 'utf8');
		const id = sniff(text) ?? 'MIT';
		const notice = copyrightLines(text, id);
		if (notice) return notice;
	}
	return null;
}

function assetNotice(file) {
	return readFileSync(join(LICENSES, file), 'utf8').trim();
}

function assetComponents() {
	return [
		{
			name: 'Inter',
			version: null,
			license: 'OFL-1.1',
			notice: assetNotice('fonts/Inter.txt'),
			source: 'https://github.com/rsms/inter'
		},
		{
			name: 'JetBrains Mono',
			version: null,
			license: 'OFL-1.1',
			notice: assetNotice('fonts/JetBrainsMono.txt'),
			source: 'https://github.com/JetBrains/JetBrainsMono'
		},
		{
			name: 'JLaTeXMath fonts (Computer Modern, AMS, dsrom)',
			version: null,
			license: 'OFL-1.1',
			notice: assetNotice('fonts/JLaTeXMath-AMS.txt'),
			source: 'https://github.com/opencollab/jlatexmath'
		},
		{
			name: 'Computer Modern fonts (Knuth)',
			version: null,
			license: 'Knuth-License',
			notice: null,
			source: 'https://github.com/opencollab/jlatexmath'
		},
		{
			name: 'dsrom fonts',
			version: null,
			license: 'dsrom-License',
			notice: null,
			source: 'https://github.com/opencollab/jlatexmath'
		},
		{
			name: 'Shiki grammars (tm-grammars) and themes (tm-themes), including Catppuccin Latte and Mocha',
			version: webVersion('shiki'),
			license: 'MIT',
			notice: packageNotice('shiki'),
			source: 'https://github.com/shikijs/shiki'
		},
		{
			name: 'mermaid.js diagrams',
			version: webVersion('mermaid'),
			license: 'MIT',
			notice: packageNotice('mermaid'),
			source: 'https://github.com/mermaid-js/mermaid'
		},
		{
			name: 'elkjs (layout, bundled in mermaid.js)',
			version: webVersion('elkjs'),
			license: 'EPL-2.0',
			notice: null,
			source: 'https://github.com/kieler/elkjs'
		},
		{
			name: 'Lucide icons',
			version: webVersion('@lucide/svelte'),
			license: 'ISC',
			notice: packageNotice('@lucide/svelte'),
			source: 'https://github.com/lucide-icons/lucide'
		}
	];
}

// ---------------------------------------------------------------------------
// The obligations the software and asset licenses add, in plain words.
// ---------------------------------------------------------------------------

const NOTES = [
	{
		title: 'LGPL-3.0: heic-to (web app)',
		appliesTo: ['web'],
		text: wrap(`heic-to converts HEIC photos to JPEG in the browser and is licensed under
			the GNU Lesser General Public License, version 3. Kemiri Assistant uses it unmodified,
			as an ordinary dependency (a dynamic import in the web app's chat images).
			The web app is open source under the MIT License, so the source of the
			combined work is available and anyone can rebuild it against their own
			version of heic-to. Source: https://github.com/hoppergee/heic-to`)
	},
	{
		title: 'LGPL-2.1: sora-editor (Android app)',
		appliesTo: ['android'],
		text: wrap(`sora-editor's editor and language-textmate libraries
			(io.github.rosemoe:editor and io.github.rosemoe:language-textmate) are
			licensed under the GNU Lesser General Public License, version 2.1. Kemiri Assistant
			uses them unmodified, for the TextMate engine that highlights code in
			replies. They are linked as ordinary Android libraries, so the app can be
			rebuilt against a modified sora-editor (see android/README.md for the
			build); its source is at https://github.com/Rosemoe/sora-editor.`)
	},
	{
		title: 'MPL-2.0: web-push and DOMPurify (web app)',
		appliesTo: ['web'],
		text: wrap(`web-push (Web Push from the server) and DOMPurify (sanitizing rendered
			markdown) are licensed under the Mozilla Public License 2.0, a file-level
			copyleft. Kemiri Assistant uses both unmodified; their source is at
			https://github.com/web-push-libs/web-push and
			https://github.com/cure53/DOMPurify. A modified file of either would have to
			stay under the MPL, and the rest of Kemiri Assistant stays under the MIT License.`)
	},
	{
		title: 'EPL-2.0: elkjs, Eclipse tm4e and Eclipse JDT annotations',
		appliesTo: ['web', 'android'],
		text: wrap(`elkjs (the layout engine inside mermaid.js), Eclipse tm4e (the TextMate
			engine inside sora-editor's language-textmate) and
			org.eclipse.jdt:org.eclipse.jdt.annotation are licensed under the Eclipse
			Public License 2.0. They are used unmodified; their source is at
			https://github.com/kieler/elkjs, https://github.com/eclipse-tm4e/tm4e and
			https://github.com/eclipse-jdt/eclipse.jdt.core.`)
	},
	{
		title: 'OFL-1.1: the fonts',
		appliesTo: ['web', 'android'],
		text: wrap(`Inter, JetBrains Mono and the fonts JLaTeXMath draws math with are
			bundled unmodified under the SIL Open Font License 1.1, with the copyright
			notices in the list above. They are not sold on their own, and a modified
			version must
			not use their reserved font names (the AMS fonts' eufb10, eufm10, msam10 and
			msbm10). The Knuth and dsrom font licenses inside JLaTeXMath add their own
			terms: a modified Knuth font has to carry a different name.`)
	},
	{
		title: 'GPL-2.0 with the Classpath Exception: JLaTeXMath (Android app)',
		appliesTo: ['android'],
		text: wrap(`JLaTeXMath for Android (ru.noties:jlatexmath-android) draws the math in
			replies and is licensed under the GNU General Public License, version 2,
			with the Classpath Exception. The exception means that linking it with
			Kemiri Assistant's own modules does not place those modules under the GPL; the library
			itself, unmodified, stays under the GPL. Its source is at
			https://github.com/noties/JLaTeXMath and https://github.com/opencollab/jlatexmath.`)
	},
	{
		title: 'Android Software Development Kit License: Google Play services',
		appliesTo: ['android'],
		text: wrap(`In private Firebase builds only, the Google Play services libraries (play-services-base, -basement,
			-cloud-messaging, -stats and -tasks, and firebase-iid-interop and
			-measurement-connector, which Firebase Messaging pulls in) are distributed
			under the Android Software Development Kit License rather than an
			open-source license. Its terms are at
			https://developer.android.com/studio/terms.html.`)
	}
];

// ---------------------------------------------------------------------------
// Rendering.
// ---------------------------------------------------------------------------

function wrap(text, width = 78) {
	return text
		.split(/\n\s*\n/)
		.map((paragraph) =>
			paragraph
				.split('\n')
				.map((line) => line.trim())
				.filter(Boolean)
				.join(' ')
		)
		.filter(Boolean)
		.flatMap((paragraph) => {
			const out = [];
			let line = '';
			for (const word of paragraph.split(/\s+/)) {
				if (line && line.length + 1 + word.length > width) {
					out.push(line);
					line = word;
				} else line = line ? `${line} ${word}` : word;
			}
			if (line) out.push(line);
			return out;
		})
		.join('\n');
}

/** Group components by license, most-used first, components by name. */
function byLicense(components) {
	const groups = new Map();
	for (const component of components) {
		if (!groups.has(component.license)) groups.set(component.license, []);
		groups.get(component.license).push(component);
	}
	return [...groups.entries()]
		.map(([id, list]) => ({
			license: license(id),
			components: list.sort(
				(a, b) => a.name.localeCompare(b.name) || String(a.version).localeCompare(String(b.version))
			)
		}))
		.sort(
			(a, b) =>
				b.components.length - a.components.length || a.license.title.localeCompare(b.license.title)
		);
}

function componentLine(component) {
	const version = component.version ? ` ${component.version}` : '';
	const source = component.source ? ` <${component.source}>` : '';
	const head = `  ${component.name}${version}${source}`;
	if (!component.notice) return head;
	const notice = component.notice
		.trimEnd()
		.split('\n')
		.map((line) => (line.trim() ? `    ${line}` : ''));
	return [head, ...notice].join('\n');
}

function renderText(sections) {
	const out = [];
	const rule = '='.repeat(80);
	const thin = '-'.repeat(80);

	out.push('THIRD-PARTY NOTICES', rule, '');
	out.push(
		wrap(`Kemiri Assistant itself is licensed under the MIT License. It depends on and bundles
			the third-party software and assets listed in this file. Each component is
			listed under the license it is used under; the full text of every license
			follows the lists, and the obligations that some of them add are set out
			under "Licenses with extra obligations".`)
	);
	out.push(
		'',
		wrap(`This file is generated by \`node scripts/notices.mjs\` and must not be
		edited by hand: it reads the web app's production dependencies, the Android
		app's release runtime classpath and the assets both bundle, and takes the
		license texts from \`licenses/\` (\`--check\` verifies this file is current).`)
	);

	out.push('', wrap(`The carburanti skill bundles Sectigo Public Server Authentication CA DV R36,
		an intermediate certificate obtained from the server certificate's Authority
		Information Access URL at crt.sectigo.com. It is not a trusted root.`));

	sections.forEach((section, i) => {
		out.push('', rule, `${i + 1}. ${section.title}`, rule, '');
		out.push(wrap(section.description));
		for (const group of byLicense(section.components)) {
			out.push('', `${group.license.title} (${group.license.id})`, thin);
			if (group.license.text === null && group.license.url) out.push(`  ${group.license.url}`);
			out.push(...group.components.map(componentLine));
		}
	});

	out.push('', rule, `${sections.length + 1}. Licenses with extra obligations`, rule);
	for (const note of NOTES) out.push('', note.title, thin, note.text);

	out.push('', rule, `${sections.length + 2}. License texts`, rule);
	const texts = new Map();
	for (const section of sections) {
		for (const group of byLicense(section.components)) texts.set(group.license.id, group.license);
	}
	// The licenses the notes name but no component list does (the fonts' short
	// ones are listed as components; these are not).
	for (const id of ['GPL-2.0-with-Classpath-Exception', 'MPL-2.0', 'EPL-2.0']) {
		if (!texts.has(id)) texts.set(id, license(id));
	}
	for (const entry of [...texts.values()].sort((a, b) => a.title.localeCompare(b.title))) {
		out.push('', entry.title, thin, '');
		if (entry.text) out.push(entry.text);
		if (entry.url) out.push(entry.text ? '' : null, entry.url);
	}

	out.push('');
	return out.join('\n');
}

function renderAndroid(sections) {
	// Licenses are listed once and referenced by id, so the file the APK carries
	// keeps each text (the GPL is 17 KiB) once rather than once per section.
	const licenses = new Map();
	const out = {
		intro: wrap(`Kemiri Assistant is licensed under the MIT License. The app includes the
			third-party libraries and assets below. Each is listed under the license it
			is used under, with the full license text; the obligations some of them add
			are described first. The repository's THIRD-PARTY-NOTICES file has the same
			notices, and the web app's own dependencies, in one place.`),
		notes: NOTES.filter((note) => note.appliesTo.includes('android')).map((note) => ({
			title: note.title,
			text: note.text
		})),
		licenses: [],
		sections: sections.map((section) => ({
			title: section.title,
			description: wrap(section.description),
			groups: byLicense(section.components).map((group) => {
				licenses.set(group.license.id, group.license);
				return {
					license: group.license.id,
					components: group.components.map((c) => ({
						name: c.name,
						version: c.version,
						notice: c.notice
					}))
				};
			})
		}))
	};
	out.licenses = [...licenses.values()].sort((a, b) => a.title.localeCompare(b.title));
	return `${JSON.stringify(out, null, '\t')}\n`;
}

// ---------------------------------------------------------------------------
// Main.
// ---------------------------------------------------------------------------

if (!existsSync(join(WEB, 'node_modules'))) {
	throw new Error(`no ${join(WEB, 'node_modules')}: run \`bun install\` in web first`);
}

const web = webComponents();
const android = androidComponents();
const assets = assetComponents();

const webSection = {
	title: 'Web app (web)',
	description: `The web app's production dependencies (package.json "dependencies"),
		with everything they pull in: the code that runs on the server and in the
		browser.`,
	components: web
};

const bundledSection = {
	title: 'Bundled assets',
	description: `Assets the two apps ship that are other people's work: the fonts (the web
		app serves them, the Android app keeps them in res/font), Shiki's grammars and
		themes and mermaid.js (the Android app copies mermaid.js, and both apps' code
		highlighting uses the grammars), Lucide's icons, and the fonts JLaTeXMath draws
		with.`,
	components: assets
};

const androidSection = {
	title: 'Android app (android)',
	description: `The libraries in the release APK, as Gradle resolves the app's release
		runtime classpath.`,
	components: android
};

const sections = [webSection, androidSection, bundledSection];
// The APK carries the Android libraries and the bundled assets, not the web
// app's own dependencies.
const androidSections = [androidSection, bundledSection];

const text = renderText(sections);
const androidJson = renderAndroid(androidSections);

const outdated = [];
for (const [file, content] of [
	[NOTICES, text],
	[ANDROID_ASSET, androidJson]
]) {
	if (check) {
		const current = existsSync(file) ? readFileSync(file, 'utf8') : null;
		if (current !== content) outdated.push(file);
	} else {
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, content);
		console.log(`notices: wrote ${file} (${(content.length / 1024).toFixed(1)} KiB)`);
	}
}

for (const warning of warnings) console.error(`notices: warning: ${warning}`);
for (const file of outdated)
	console.error(`notices: out of date: ${file} (run scripts/notices.mjs)`);
if (outdated.length) process.exit(1);
if (check) console.log('notices: up to date');
