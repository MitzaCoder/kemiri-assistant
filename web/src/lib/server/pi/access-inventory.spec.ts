import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

// A review tripwire, not a runtime policy. Inspect each new call before accepting
// a snapshot change. Include arguments so changing a fixed path to a tool input
// also requires review. Imports are tracked as well as common global APIs.
it('has no unreviewed server file or process entry points', () => {
	const inventory: string[] = [];
	for (const root of ['.', 'src/lib/server', 'src/routes', '../cli']) {
		const files =
			root === '.'
				? ['server.mjs']
				: readdirSync(root, { recursive: true, encoding: 'utf8' }).sort();
		for (const file of files) {
			if (!/\.(?:ts|mjs|js)$/.test(file) || /\.(?:spec|test)\.ts$/.test(file)) continue;
			const name = path.join(root, file);
			const source = ts.createSourceFile(
				name,
				readFileSync(name, 'utf8'),
				ts.ScriptTarget.Latest,
				true
			);
			const names = new Set<string>();
			const record = (node: ts.Node) =>
				inventory.push(`${name}: ${node.getText(source).replace(/\s+/g, ' ').slice(0, 200)}`);
			for (const stmt of source.statements) {
				if (
					!ts.isImportDeclaration(stmt) ||
					!/(?:child_process|["':]fs(?:\/promises)?["']|playwright|node:worker_threads|["']bun["'])/.test(
						stmt.moduleSpecifier.getText(source)
					)
				)
					continue;
				record(stmt);
				const clause = stmt.importClause;
				if (clause?.name) names.add(clause.name.text);
				const bindings = clause?.namedBindings;
				if (bindings && ts.isNamedImports(bindings))
					for (const el of bindings.elements) names.add(el.name.text);
				if (bindings && ts.isNamespaceImport(bindings)) names.add(bindings.name.text);
			}
			function visit(node: ts.Node) {
				if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
					const callee = node.expression.getText(source);
					if (
						names.has(callee.split('.')[0]) ||
						/^(?:Bun\.(?:file|spawn|spawnSync|write)|exec|require|Worker|createAgentSession|.*\.launch|.*\.readFile|import)$/.test(
							callee
						)
					)
						record(node);
				}
				ts.forEachChild(node, visit);
			}
			visit(source);
		}
	}
	expect(inventory).toMatchSnapshot();
});
