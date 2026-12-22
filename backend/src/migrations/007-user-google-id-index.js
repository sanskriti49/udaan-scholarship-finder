export const id = "007-user-google-id-index";

export async function up({ db, models, log = console.log }) {
	const users = db.collection("users");

	const duplicates = await users
		.aggregate([
			{ $match: { googleId: { $type: "string" } } },
			{
				$group: {
					_id: "$googleId",
					count: { $sum: 1 },
					emails: { $push: "$email" },
					userIds: { $push: "$_id" },
				},
			},
			{ $match: { count: { $gt: 1 } } },
		])
		.toArray();

	if (duplicates.length > 0) {
		const summary = duplicates
			.map(
				d =>
					`googleId '${d._id}' shared by ${d.count} accounts (${d.emails.join(", ")})`,
			)
			.join("; ");
		throw new Error(
			`[${id}] Aborting index creation: duplicate non-null googleId values detected: ${summary}. Manual resolution required.`,
		);
	}

	await users.createIndex(
		{ googleId: 1 },
		{
			unique: true,
			partialFilterExpression: { googleId: { $type: "string" } },
			name: "googleId_partial_unique",
		},
	);

	log(`[${id}] successfully created partial unique index 'googleId_partial_unique' on users`);
	return { created: true, name: "googleId_partial_unique" };
}
