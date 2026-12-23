import {
	Route,
	Laptop,
	ListChecks,
	Map as MapIcon,
	Plane,
	Package,
	Backpack,
	Utensils,
	Wallet,
	Calendar,
	ChartLine,
	House,
	TrainFront,
	Sun
} from '@lucide/svelte';
import type { Component } from 'svelte';

/** The Lucide icons a manifest's `icon` name may name; anything else shows a package. */
const ICONS: Record<string, Component> = {
	plane: Plane,
	flight: Plane,
	map: MapIcon,
	'map-pin': MapIcon,
	route: Route,
	laptop: Laptop,
	computer: Laptop,
	'list-checks': ListChecks,
	list: ListChecks,
	checklist: ListChecks,
	suitcase: Backpack,
	luggage: Backpack,
	wallet: Wallet,
	budget: Wallet,
	utensils: Utensils,
	food: Utensils,
	calendar: Calendar,
	calendarDays: Calendar,
	chart: ChartLine,
	'chart-line': ChartLine,
	home: House,
	house: House,
	train: TrainFront,
	weather: Sun,
	sun: Sun
};

/** Resolve a manifest `icon` (a Lucide name) to a component, with a fallback. */
export function artifactIcon(name: string | null | undefined): Component {
	if (!name) return Package;
	const normalized = name.trim().toLowerCase().replace(/_/g, '-');
	return ICONS[normalized] ?? ICONS[normalized.replace(/-/g, '')] ?? Package;
}
