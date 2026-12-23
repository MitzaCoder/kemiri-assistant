import {
	buildExport,
	buildFrame,
	type BuildExportOptions,
	type BuildFrameOptions
} from '../build/index.ts';

/**
 * One artifact build, in its own `node` process (`build-api.ts` spawns it).
 * The job comes as a JSON argument; the result goes back as JSON on stdout.
 * Nothing else is printed to stdout.
 */
interface Job {
	export?: boolean;
	options: BuildFrameOptions & Partial<BuildExportOptions>;
}

const job = JSON.parse(process.argv[2] ?? '{}') as Job;
const result = job.export
	? await buildExport(job.options as BuildExportOptions)
	: await buildFrame(job.options);
// A marked single line, so stray tool output on stdout cannot confuse the parent.
// Written asynchronously, with backpressure: the page can be megabytes, larger
// than the pipe's buffer, so a synchronous write can fail with EAGAIN while the
// parent is busy and not yet draining it.
await new Promise<void>((resolve, reject) => {
	process.stdout.write(`@@kemiri-assistant-build@@${JSON.stringify(result)}`, (error) =>
		error ? reject(error) : resolve()
	);
});
