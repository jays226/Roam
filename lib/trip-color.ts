// A consistent solid color per trip for headers (no photos). All have ≥ 6:1 contrast with white text.
const COLORS=['#315e70','#9c3a14','#55399a','#1b643d','#962a51','#13615f','#7a4f00','#2f4a8a'];
export function tripColor(seed:string){let h=0;for(const c of seed)h=(h*31+c.charCodeAt(0))>>>0;return COLORS[h%COLORS.length]}
