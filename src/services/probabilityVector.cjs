// Only for complete model probability vectors. Odds, free weights and
// individual scalar percentages have different contracts.
const component = (value) => {
  if (typeof value !== "number" && (typeof value !== "string"
    || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()))) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 100 ? number : null;
};

const aliasedComponent = (value, name, code) => {
  const primary = component(value[name] ?? value[code]);
  if (value[name] != null && value[code] != null && primary !== component(value[code])) return null;
  return primary;
};

const identity = (value) => value;
const normalizeVector = (values, round = identity) => {
  if (values.includes(null)) return null;
  // A 1 or 0.5 alongside 75 is a percentage too. Retain the per-component
  // rounding used by fixed-precision decision snapshots, then renormalize.
  const scale = values.some((value) => value > 1) ? 100 : 1;
  const decimals = values.map((value) => round(value / scale));
  const total = decimals.reduce((sum, value) => sum + value, 0);
  // Integer signature components can add up to 99 or 101 after rounding.
  // Do not turn arbitrary weights or a mixed-unit vector into a forecast.
  if (Math.abs(total - 1) > 0.01 + 1e-12) return null;
  return decimals.map((value) => round(value / total));
};

const probabilityTripletFromFinal = (value, round) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const probabilities = normalizeVector([
    aliasedComponent(value, "home", "1"),
    aliasedComponent(value, "draw", "X"),
    aliasedComponent(value, "away", "2"),
  ], round);
  if (!probabilities) return null;
  return { "1": probabilities[0], X: probabilities[1], "2": probabilities[2] };
};

const probabilityPair = (value, firstKey, secondKey, round) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const probabilities = normalizeVector([component(value[firstKey]), component(value[secondKey])], round);
  return probabilities ? { [firstKey]: probabilities[0], [secondKey]: probabilities[1] } : null;
};

const probabilityTripletFromSignature = (signature) => {
  const tail = String(signature || "").split("|").at(-1) || "";
  const match = tail.match(/^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/);
  return match ? probabilityTripletFromFinal({ home: match[1], draw: match[2], away: match[3] }) : null;
};

module.exports = { probabilityTripletFromFinal, probabilityTripletFromSignature, probabilityPair };
