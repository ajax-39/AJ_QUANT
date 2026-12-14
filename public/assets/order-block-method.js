export const ORDER_BLOCK_RULES=Object.freeze({minutes:5,structureBars:8,originBars:7,minimumVolumeMultiple:1.05});
export function orderBlockMethod(){const r=ORDER_BLOCK_RULES;return [
 'Wait for a completed '+r.minutes+'-minute candle to close beyond the prior '+r.structureBars+'-bar high or low.',
 'Its volume must reach at least '+r.minimumVolumeMultiple+'× the mean volume of those prior bars.',
 'The last opposite candle within '+r.originBars+' bars defines the full low–high zone.',
 'A later completed close beyond the far edge invalidates the zone.'
 ];}
