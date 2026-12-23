/** The shapes the kit's components expect; `data/` files follow them. */

/** One thing on a day of a plan. */
export interface Activity {
	id: string;
	title: string;
	/** `18:30`, or a range like `18:30–20:00`. */
	time?: string;
	note?: string;
	place?: string;
	kind?: string;
}

export interface PlanDay {
	id: string;
	/** `Mon 12 Oct`, or a short `Mon`. */
	label: string;
	/** ISO date, when the page wants to show it. */
	date?: string;
	activities: Activity[];
}

/** One tickable thing to pack or do. */
export interface ChecklistItem {
	id: string;
	label: string;
	note?: string;
	group?: string;
}

/** One line of a budget. */
export interface BudgetItem {
	id: string;
	label: string;
	amount: number;
	currency: string;
	/** `stay`, `food`, `transport`, … */
	kind?: string;
	note?: string;
}

export interface Place {
	id: string;
	name: string;
	/** `food`, `museum`, `view`, … */
	kind?: string;
	address?: string;
	note?: string;
	lat?: number;
	lon?: number;
	/** `09:00–18:00`, or `closed Mon`. */
	hours?: string;
	url?: string;
	image?: string;
	tags?: string[];
}

/** A used-laptop-style listing. */
export interface Listing {
	id: string;
	title: string;
	price?: number;
	/** ISO 4217, e.g. `RON`. */
	currency?: string;
	site?: string;
	url?: string;
	image?: string;
	city?: string;
	date?: string;
	/** Provenance line the page shows verbatim. */
	source?: string;
	/** Free-form, rendered as rows. */
	[key: string]: unknown;
}

export interface MapMarker {
	id: string;
	lat: number;
	lon: number;
	title?: string;
}
