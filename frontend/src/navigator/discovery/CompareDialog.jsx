import { X } from "lucide-react";
import Dialog from "./Dialog";
import { CheckIcon } from "./ResultCard";
import { LEVELS } from "./discoveryFields";
import { comparisonRows } from "./discoveryResults";

const levelLabel = (value) => LEVELS.find(([key]) => key === value)?.[1] ?? value;
export default function CompareDialog({ items, onRemove, onOpen, onClose }) {
	return (
		<Dialog wide title={`Compare ${items.length} scholarships`} onClose={onClose}>
			<div className="dsc-compare" tabIndex={0} role="region" aria-label="Comparison table">
				<table>
					<thead><tr><th scope="col"><span className="nvd-sr">Detail</span></th>{items.map((item) => <th scope="col" key={item.id}><span>{item.title}</span><div><button type="button" onClick={() => onOpen(item)}>Details</button><button type="button" className="dsc-icon" onClick={() => onRemove(item.id)} aria-label={`Remove ${item.title} from comparison`}><X size={16} aria-hidden="true" /></button></div></th>)}</tr></thead>
					<tbody>{comparisonRows(items, levelLabel).map((row) => <tr key={row.label}><th scope="row">{row.label}</th>{row.cells.map((cell, index) => <td key={items[index].id}>{cell.map((entry, position) => <p key={position}>{entry.status && <CheckIcon status={entry.status} />}{entry.text}</p>)}</td>)}</tr>)}</tbody>
				</table>
			</div>
		</Dialog>
	);
}
