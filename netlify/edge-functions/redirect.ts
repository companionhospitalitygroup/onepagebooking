const SYNXIS_BASE_URL = "https://be.synxis.com/";
const SYNXIS_HOTEL = "102467";
const SYNXIS_CHAIN = "5154";
const SYNXIS_CONFIG = "THE_COMPANION_VIENNA";
const SYNXIS_THEME = "THE_COMPANION_VIENNA";
const HOTEL_TIME_ZONE = "Europe/Vienna";

const SYNXIS_PASSTHROUGH_PARAMS = [
	"corp",
	"group",
	"iata",
	"accesscode",
	"rate",
	"room",
	"currency",
	"productcurrency",
	"level",
	"childages",
];

const TRACKING_EXACT_PARAMS = new Set(["gclid", "fbclid", "msclkid", "_gl"]);

function getHotelToday(now: Date = new Date()): string {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone: HOTEL_TIME_ZONE,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(now);
}

function isValidYmd(year: number, month: number, day: number): boolean {
	if (month < 1 || month > 12 || day < 1 || day > 31) return false;
	const d = new Date(Date.UTC(year, month - 1, day));
	return (
		d.getUTCFullYear() === year &&
		d.getUTCMonth() === month - 1 &&
		d.getUTCDate() === day
	);
}

function formatYmd(year: number, month: number, day: number): string {
	return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function normalizeDate(raw: string | null): string | null {
	if (!raw) return null;
	const value = raw.trim();

	// YYYY-MM-DD
	let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
	if (m) {
		const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
		return isValidYmd(y, mo, d) ? formatYmd(y, mo, d) : null;
	}

	// DD.MM.YYYY (e.g. legacy calendarstartdate=01.03.2026)
	m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value);
	if (m) {
		const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
		return isValidYmd(y, mo, d) ? formatYmd(y, mo, d) : null;
	}

	// YYYYMMDD
	m = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
	if (m) {
		const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
		return isValidYmd(y, mo, d) ? formatYmd(y, mo, d) : null;
	}

	return null;
}

function addDays(ymd: string, days: number): string {
	const [y, mo, d] = ymd.split("-").map(Number);
	const date = new Date(Date.UTC(y, mo - 1, d + days));
	return formatYmd(
		date.getUTCFullYear(),
		date.getUTCMonth() + 1,
		date.getUTCDate(),
	);
}

function parseIntList(raw: string | null, min: number): number[] | null {
	if (!raw) return null;
	const parts = raw
		.split(",")
		.map((part) => part.trim())
		.filter((part) => part.length > 0);
	if (parts.length === 0) return null;

	const nums: number[] = [];
	for (const part of parts) {
		if (!/^\d+$/.test(part)) return null;
		nums.push(Math.max(min, Number(part)));
	}
	return nums;
}

function parseOccupancies(
	raw: string | null,
): { adults: number[]; children: number[] } | null {
	if (!raw) return null;
	const roomSpecs = raw
		.split(",")
		.map((part) => part.trim())
		.filter((part) => part.length > 0);
	if (roomSpecs.length === 0) return null;

	const adults: number[] = [];
	const children: number[] = [];
	for (const spec of roomSpecs) {
		const parts = spec.split("-").map((p) => p.trim());
		if (parts.length < 1 || !/^\d+$/.test(parts[0])) return null;
		const a = Math.max(1, Number(parts[0]));
		const c =
			parts.length >= 2 && /^\d+$/.test(parts[1])
				? Math.max(0, Number(parts[1]))
				: 0;
		adults.push(a);
		children.push(c);
	}
	return { adults, children };
}

function normalizeLocale(raw: string | null, pathname: string): string | null {
	const candidate = raw?.trim();
	if (candidate) {
		const lower = candidate.toLowerCase();
		if (lower === "de" || lower.startsWith("de-") || lower.startsWith("de_")) {
			return "de-DE";
		}
		if (lower === "en" || lower.startsWith("en-") || lower.startsWith("en_")) {
			return "en-US";
		}
		if (/^[a-z]{2}-[a-z]{2}$/i.test(candidate)) {
			const [lang, region] = candidate.split("-");
			return `${lang.toLowerCase()}-${region.toUpperCase()}`;
		}
	}

	const pathLower = pathname.toLowerCase();
	if (pathLower === "/de" || pathLower.startsWith("/de/")) return "de-DE";
	if (pathLower === "/en" || pathLower.startsWith("/en/")) return "en-US";

	return null;
}

export function buildSynxisUrl(inputUrl: URL, now: Date = new Date()): string {
	const ciParams = new Map<string, string>();
	for (const [key, value] of inputUrl.searchParams.entries()) {
		const lower = key.toLowerCase();
		if (!ciParams.has(lower) || value.trim().length > 0) {
			ciParams.set(lower, value);
		}
	}

	const pick = (...keys: string[]): string | null => {
		for (const key of keys) {
			const val = ciParams.get(key.toLowerCase());
			if (val !== undefined && val.trim().length > 0) return val.trim();
		}
		return null;
	};

	const target = new URL(SYNXIS_BASE_URL);
	target.searchParams.set("Hotel", SYNXIS_HOTEL);
	target.searchParams.set("Chain", SYNXIS_CHAIN);
	target.searchParams.set("config", SYNXIS_CONFIG);
	target.searchParams.set("theme", SYNXIS_THEME);

	// Locale
	const locale = normalizeLocale(
		pick("locale", "lang", "language"),
		inputUrl.pathname,
	);
	if (locale) {
		target.searchParams.set("locale", locale);
	}

	// Dates (ignore past dates so expired campaign links gracefully default to today)
	const today = getHotelToday(now);
	const arrive = normalizeDate(
		pick("arrive", "arrival", "checkin", "calendarstartdate"),
	);
	const depart = normalizeDate(pick("depart", "departure", "checkout"));

	if (arrive && arrive >= today) {
		target.searchParams.set("arrive", arrive);
		target.searchParams.set(
			"depart",
			depart && depart > arrive ? depart : addDays(arrive, 1),
		);
	}

	// Rooms & guests
	const parsedOccupancies = parseOccupancies(pick("occupancies"));
	if (parsedOccupancies) {
		target.searchParams.set("adult", parsedOccupancies.adults.join(","));
		target.searchParams.set("child", parsedOccupancies.children.join(","));
		target.searchParams.set("rooms", String(parsedOccupancies.adults.length));
	} else {
		const adultList = parseIntList(pick("adult", "adults"), 1);
		const childList = parseIntList(pick("child", "children"), 0);
		const roomsRaw = pick("rooms");
		const parsedRooms =
			roomsRaw && /^\d+$/.test(roomsRaw) ? Math.max(1, Number(roomsRaw)) : null;

		if (adultList || childList || parsedRooms) {
			const roomCount = Math.max(
				parsedRooms ?? 1,
				adultList?.length ?? 1,
				childList?.length ?? 1,
			);
			if (adultList) {
				target.searchParams.set("adult", adultList.join(","));
			}
			if (childList) {
				target.searchParams.set("child", childList.join(","));
			} else if (adultList) {
				target.searchParams.set(
					"child",
					Array(adultList.length).fill(0).join(","),
				);
			}
			target.searchParams.set("rooms", String(roomCount));
		}
	}

	// Promo / booking code
	const promo = pick("promo", "bookingcode", "code", "promocode", "voucher");
	if (promo) {
		target.searchParams.set("promo", promo);
	}

	// Preserve SynXis-native special codes & parameters
	for (const param of SYNXIS_PASSTHROUGH_PARAMS) {
		const val = pick(param);
		if (val) {
			target.searchParams.set(param, val);
		}
	}

	// Preserve marketing / analytics tracking parameters
	for (const [key, value] of inputUrl.searchParams.entries()) {
		const lower = key.toLowerCase();
		if (
			(lower.startsWith("utm_") || TRACKING_EXACT_PARAMS.has(lower)) &&
			value.trim().length > 0
		) {
			target.searchParams.set(key, value);
		}
	}

	return target.toString();
}

export default async function handler(request: Request): Promise<Response> {
	const inputUrl = new URL(request.url);
	const destination = buildSynxisUrl(inputUrl);

	return new Response(null, {
		status: 302,
		headers: {
			Location: destination,
			"Cache-Control": "no-store",
		},
	});
}

export const config = {
	path: "/*",
	excludedPath: ["/robots.txt", "/favicon.ico"],
};
