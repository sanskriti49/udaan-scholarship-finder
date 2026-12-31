import JobRun from "../models/JobRun.js";

/** Remembers how background jobs went, in the database and in memory so the health check never has to wait. */
export class JobMonitor {
	constructor({ Model = JobRun, clock = () => new Date() } = {}) { this.Model = Model; this.clock = clock; this.jobs = new Map(); }

	/** Reads what earlier runs left behind, so a server that has just woken knows when reminders last went out. */
	async load() {
		for (const { _id, ...row } of await this.Model.find({}).lean()) if (!this.jobs.has(_id)) this.jobs.set(_id, row);
	}

	async save(name, changes) {
		this.jobs.set(name, { failuresInARow: 0, ...this.jobs.get(name), ...changes });
		// Keeping this note must never stop the job itself.
		await Promise.resolve(this.Model.updateOne({ _id: name }, { $set: changes }, { upsert: true })).catch((error) => console.warn(`[Jobs] Could not record ${name}:`, error.message));
	}

	async track(name, work) {
		const started = this.clock();
		await this.save(name, { lastStartedAt: started });
		const took = () => this.clock().getTime() - started.getTime();
		try {
			const result = await work();
			await this.save(name, { lastSuccessAt: this.clock(), durationMs: took(), failuresInARow: 0, lastError: null, result: result ?? null });
			return result;
		} catch (error) {
			await this.save(name, { lastFailureAt: this.clock(), durationMs: took(), failuresInARow: (this.jobs.get(name)?.failuresInARow || 0) + 1, lastError: String(error?.message || error).slice(0, 300) });
			throw error;
		}
	}

	/** Safe to show publicly: times and names only, never an error text. */
	summary(names) {
		const rows = names.map((name) => this.jobs.get(name));
		const times = rows.map((row) => row?.lastSuccessAt && new Date(row.lastSuccessAt).getTime());
		return {
			// The oldest one: every job has worked at least this recently.
			allRanAt: times.every(Boolean) && times.length ? new Date(Math.min(...times)) : null,
			failing: names.filter((name) => this.jobs.get(name)?.failuresInARow > 0),
		};
	}

	details() { return Object.fromEntries(this.jobs); }
}

export const jobMonitor = new JobMonitor();
