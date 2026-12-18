// Check token boundaries and common English inflections without accepting arbitrary stems.
const irregular = new Map(
	[
		"bad worse worst",
		"be am is are was were been being",
		"bear bore born borne",
		"beat beat beaten",
		"become became",
		"begin began begun",
		"bend bent",
		"bind bound",
		"bite bit bitten",
		"bless blessed blest",
		"blow blew blown",
		"break broke broken",
		"bring brought",
		"build built",
		"burn burnt burned",
		"buy bought",
		"catch caught",
		"child children",
		"choose chose chosen",
		"come came",
		"cost cost",
		"cut cut",
		"deal dealt",
		"dig dug",
		"do does did done",
		"draw drew drawn",
		"dream dreamt dreamed",
		"drink drank drunk",
		"drive drove driven",
		"eat ate eaten",
		"fall fell fallen",
		"feed fed",
		"feel felt",
		"fight fought",
		"find found",
		"fly flew flown",
		"foot feet",
		"forget forgot forgotten",
		"forgive forgave forgiven",
		"freeze froze frozen",
		"get got gotten",
		"give gave given",
		"go goes went gone",
		"good better best",
		"grow grew grown",
		"hang hung hanged",
		"have has had",
		"hear heard",
		"hide hid hidden",
		"hit hit",
		"hold held",
		"hurt hurt",
		"keep kept",
		"know knew known",
		"lay laid",
		"lead led",
		"learn learnt learned",
		"leave left",
		"lend lent",
		"let let",
		"lie lay lain lied",
		"light lit lighted",
		"lose lost",
		"make made",
		"man men",
		"mean meant",
		"meet met",
		"mouse mice",
		"pay paid",
		"person people",
		"prove proved proven",
		"put put",
		"read read",
		"ride rode ridden",
		"ring rang rung",
		"rise rose risen",
		"run ran",
		"say said",
		"see saw seen",
		"seek sought",
		"sell sold",
		"send sent",
		"set set",
		"shake shook shaken",
		"shine shone shined",
		"shoot shot",
		"show showed shown",
		"shut shut",
		"sing sang sung",
		"sink sank sunk",
		"sit sat",
		"sleep slept",
		"slide slid",
		"smell smelt smelled",
		"speak spoke spoken",
		"spend spent",
		"split split",
		"spread spread",
		"spring sprang sprung",
		"stand stood",
		"steal stole stolen",
		"strike struck stricken",
		"swear swore sworn",
		"sweep swept",
		"swim swam swum",
		"swing swung",
		"take took taken",
		"teach taught",
		"tear tore torn",
		"tell told",
		"think thought",
		"throw threw thrown",
		"tooth teeth",
		"understand understood",
		"wake woke woken",
		"wear wore worn",
		"win won",
		"wind wound",
		"woman women",
		"write wrote written",
	].map((entry) => {
		const [base, ...forms] = entry.split(" ");
		return [base, forms] as const;
	}),
);
// For longer words the spelling depends on stress. Leave ambiguous doubles
// to the sentence-level review (e.g. travelling/traveling, admitting).
function matches(base: string, word: string) {
	if (base === word || irregular.get(base)?.includes(word) || word === base + "'s") return true;
	const y = /[^aeiou]y$/.test(base);
	const plural = y
		? base.slice(0, -1) + "ies"
		: /(s|x|z|ch|sh)$/.test(base)
			? base + "es"
			: base + "s";
	if (
		(base !== "go" && base !== "do" && word === plural) ||
		(/fe?$/.test(base) && word === base.replace(/fe?$/, "ves"))
	)
		return true;
	const dropE = /[^eoy]e$/.test(base);
	const ing = base.endsWith("ie") ? base.slice(0, -2) + "y" : dropE ? base.slice(0, -1) : base;
	const doubled = /[^aeiou][aeiou][b-df-hj-np-tv-z]$/.test(base) && !/[wxy]$/.test(base);
	const monosyllable = /^[^aeiou]*[aeiou][^aeiou]$/.test(base);
	const regularPast = !irregular.has(base);
	if (doubled) {
		const stem = base + base.slice(-1);
		if (word === stem + "ing" || (regularPast && word === stem + "ed")) return true;
		if (monosyllable) return false;
	}
	const past = y ? base.slice(0, -1) + "ied" : base.endsWith("e") ? base + "d" : base + "ed";
	return word === ing + "ing" || (regularPast && word === past);
}
export function matchesForm(base: string, form: string) {
	const tokens = (text: string) => text.toLowerCase().replace(/’/g, "'").split(/\s+/);
	const words = tokens(base),
		actual = tokens(form);
	return words.length === actual.length && words.every((word, i) => matches(word, actual[i]!));
}
