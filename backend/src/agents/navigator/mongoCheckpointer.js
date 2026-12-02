import {
	BaseCheckpointSaver,
	WRITES_IDX_MAP,
	compareWritesSortKeys,
	writesSortKey,
} from "@langchain/langgraph-checkpoint";
import { NavigatorError } from "./contracts.js";
import { gzip, gunzip } from "node:zlib";
import { promisify } from "node:util";

const compress = promisify(gzip),
	decompress = promisify(gunzip);
const MAX_DECODED_BYTES = 4 * 1024 * 1024;

/** MongoDB-backed, run-owned checkpointer. Each write is fenced in the SAME run document. */
export class NavigatorMongoCheckpointer extends BaseCheckpointSaver {
	constructor({ store, lease, signal }) {
		super();
		this.store = store;
		this.lease = lease;
		this.signal = signal;
	}
	config(checkpointId) {
		return {
			configurable: {
				thread_id: this.lease.runId,
				checkpoint_ns: "",
				...(checkpointId ? { checkpoint_id: checkpointId } : {}),
			},
		};
	}
	validate(config) {
		if (this.signal?.aborted)
			throw new NavigatorError("CANCELLED", "This execution has stopped.");
		if (
			config.configurable?.thread_id !== this.lease.runId ||
			(config.configurable?.checkpoint_ns ?? "") !== ""
		)
			throw new NavigatorError(
				"CHECKPOINT_SCOPE",
				"The checkpoint does not belong to this execution.",
			);
	}
	async encode(value) {
		const [type, bytes] = await this.serde.dumpsTyped(value);
		if (bytes.length > MAX_DECODED_BYTES)
			throw new NavigatorError(
				"CHECKPOINT_LIMIT",
				"The investigation reached its checkpoint size limit.",
			);
		const compressed = bytes.length >= 4096;
		return {
			type,
			...(compressed ? { compressed: true } : {}),
			data: Buffer.from(compressed ? await compress(bytes) : bytes).toString(
				"base64",
			),
		};
	}
	async decode(value) {
		const bytes = Buffer.from(value.data, "base64");
		return this.serde.loadsTyped(
			value.type,
			value.compressed
				? await decompress(bytes, { maxOutputLength: MAX_DECODED_BYTES })
				: bytes,
		);
	}
	async tuple(record) {
		if (this.decoded?.record === record)
			return structuredClone(this.decoded.tuple);
		const writes = [...record.writes].sort((a, b) =>
			compareWritesSortKeys(
				writesSortKey(a.path, a.taskId, a.index),
				writesSortKey(b.path, b.taskId, b.index),
			),
		);
		const tuple = {
			config: this.config(record.id),
			checkpoint: await this.decode(record.checkpoint),
			metadata: await this.decode(record.metadata),
			...(record.parentId
				? { parentConfig: this.config(record.parentId) }
				: {}),
			pendingWrites: await Promise.all(
				writes.map(async (write) => [
					write.taskId,
					write.channel,
					await this.decode(write.value),
				]),
			),
		};
		this.decoded = { record, tuple };
		return structuredClone(tuple);
	}
	async getTuple(config) {
		this.validate(config);
		const run = (this.saved ??= await this.store.readCheckpoint(this.lease));
		const id = config.configurable?.checkpoint_id;
		const record = id
			? run.checkpoints.find((item) => item.id === id)
			: run.checkpoints[0];
		return record ? this.tuple(record) : undefined;
	}
	async *list(config, options = {}) {
		this.validate(config);
		const run = (this.saved ??= await this.store.readCheckpoint(this.lease));
		let records = run.checkpoints;
		if (options.before?.configurable?.checkpoint_id) {
			const position = records.findIndex(
				(record) => record.id === options.before.configurable.checkpoint_id,
			);
			records = position < 0 ? [] : records.slice(position + 1);
		}
		for (const record of records.slice(0, Math.min(options.limit ?? 3, 3))) {
			const tuple = await this.tuple(record);
			if (
				options.filter &&
				Object.entries(options.filter).some(
					([key, value]) => tuple.metadata?.[key] !== value,
				)
			)
				continue;
			yield tuple;
		}
	}
	async put(config, checkpoint, metadata) {
		this.validate(config);
		const [encoded, encodedMetadata] = await Promise.all([
			this.encode(checkpoint),
			this.encode(metadata),
		]);
		const parentId = config.configurable?.checkpoint_id ?? null;
		// Exit durability may submit interrupt writes alongside the new snapshot.
		// Serialize saver callbacks in-process and publish the complete record atomically.
		await this.write(async () => {
			const run = (this.saved ??= await this.store.readCheckpoint(this.lease));
			const record = {
				id: checkpoint.id,
				parentId,
				checkpoint: encoded,
				metadata: encodedMetadata,
				writes:
					run.pendingCheckpointWrites.find((item) => item.id === checkpoint.id)
						?.writes ?? [],
			};
			this.validate(config);
			await this.store.writeCheckpoint(
				this.lease,
				parentId,
				record,
				checkpoint.channel_values?.session?.context?.passages?.length ?? 0,
			);
			this.saved = { checkpoints: [record], pendingCheckpointWrites: [] };
		});
		return this.config(checkpoint.id);
	}
	write(fn) {
		const next = (this.writing ?? Promise.resolve()).then(fn);
		this.writing = next.catch(() => {});
		return next;
	}
	async putWrites(config, writes, taskId, taskPath = "") {
		this.validate(config);
		// The control record stores sanitized failure codes. Error task writes can
		// carry transport details and are unnecessary to resume the failed stage.
		writes = writes.filter(([channel]) => channel !== "__error__");
		if (!writes.length) return;
		await this.write(async () => {
			const values = await Promise.all(
				writes.map(async ([channel, value], index) => ({
					taskId,
					channel,
					index: WRITES_IDX_MAP[channel] ?? index,
					path: taskPath,
					value: await this.encode(value),
				})),
			);
			let saved;
			await this.store.mutate(
				this.lease,
				(run) => {
					this.validate(config);
					const id = config.configurable?.checkpoint_id;
					if (!id)
						throw new NavigatorError(
							"CHECKPOINT_CONFLICT",
							"A checkpoint ID is required for pending writes.",
						);
					let record =
						run.checkpoints.find((item) => item.id === id) ??
						run.pendingCheckpointWrites.find((item) => item.id === id);
					// LangGraph can persist interrupt writes before put() creates their checkpoint.
					if (!record) {
						if (run.pendingCheckpointWrites.length >= 3)
							throw new NavigatorError(
								"CHECKPOINT_LIMIT",
								"Too many uncommitted checkpoints.",
							);
						record = { id, writes: [] };
						run.pendingCheckpointWrites.push(record);
					}
					for (const value of values) {
						const index = record.writes.findIndex(
							(write) =>
								write.taskId === value.taskId && write.index === value.index,
						);
						if (index < 0) record.writes.push(value);
						else if (value.index < 0) record.writes[index] = value;
					}
					if (record.writes.length > 64)
						throw new NavigatorError(
							"CHECKPOINT_LIMIT",
							"Too many pending checkpoint writes.",
						);
					saved = {
						checkpoints: run.checkpoints,
						pendingCheckpointWrites: run.pendingCheckpointWrites,
					};
					return saved;
				},
				true,
			);
			this.saved = saved;
		});
	}
	async deleteThread(threadId) {
		this.validate({ configurable: { thread_id: threadId } });
		await this.store.mutate(this.lease, () => ({
			checkpoints: [],
			pendingCheckpointWrites: [],
		}));
		this.saved = { checkpoints: [], pendingCheckpointWrites: [] };
	}
}
