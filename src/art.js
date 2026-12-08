// Light line drawings, one per kind of business, shown faintly on the card.
// Each is drawn on a 24 by 24 grid with strokes only.
const ART = {
  barber: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.6 7.5 20 18M8.6 16.5 20 6"/>',
  nails: '<rect x="9.5" y="2" width="5" height="8" rx="1"/><path d="M8 10h8l2 4v6a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-6z"/>',
  lashes: '<path d="M3 11c2.500 3.500 5.500 5 9 5s6.500-1.500 9-5"/><path d="M12 16v3.500M7.500 15l-1.500 3M16.500 15l1.500 3M4 13l-2 2M20 13l2 2"/>',
  skin: '<path d="M12 3c3.500 4.500 6 7.500 6 11a6 6 0 0 1-12 0c0-3.500 2.500-6.500 6-11z"/><path d="M9.500 14.500a2.500 2.500 0 0 0 2.500 2.500"/>',
  salon: '<path d="M3 7h18v4H3z"/><path d="M6 11v7M9 11v7M12 11v7M15 11v7M18 11v7"/>',
  cafe: '<path d="M5 9h11v6a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z"/><path d="M16 10h1.500a2.500 2.500 0 0 1 0 5H16"/><path d="M8 3v3M12 3v3"/>',
  other: '<path d="M12 3l2.700 5.600 6.100.800-4.500 4.300 1.100 6.100L12 16.900 6.600 19.800l1.100-6.100L3.200 9.400l6.100-.800z"/>',
};
const artFor = (kind) => ART[kind] || ART.other;
module.exports = { ART, artFor };
