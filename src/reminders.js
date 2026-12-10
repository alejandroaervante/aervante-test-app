// "Come back" reminders, worded for the kind of business and sent to the client's Wallet card.
const DAY = 24 * 60 * 60 * 1000;

// For each kind: how long after a visit a client is usually due, and a few ways to say so.
const KINDS = {
  barber: { label: 'Barber', reward: 'Free cut', price: 35, days: 21, lines: ['Time to bring that fade back.', 'Your cut is due. Come through.', 'Getting a little grown out? We got you.'] },
  nails: { label: 'Nails', reward: 'Free fill', price: 50, days: 18, lines: ['Time for a fill.', 'Your nails are due for a refresh.', 'Ready for a new set?'] },
  lashes: { label: 'Lashes', reward: 'Free fill', price: 80, days: 18, lines: ['Time for a lash fill.', 'Keep them full. Your fill is due.', 'Your lashes are ready for a refresh.'] },
  skin: { label: 'Skincare', reward: 'Free facial', price: 90, days: 28, lines: ['Time for your next facial.', 'Your skin is due for a refresh.', 'Ready to glow again?'] },
  salon: { label: 'Hair salon', reward: 'Free blowout', price: 75, days: 42, lines: ['Time for a refresh.', 'Your hair is due for some love.', 'Ready for your next appointment?'] },
  cafe: { label: 'Coffee or food', reward: 'Free coffee', price: 8, days: 7, lines: ['Been a minute. Come grab one.', 'Your usual is waiting.', 'We saved your spot.'] },
  other: { label: 'Other', reward: 'Free visit', price: 30, days: 30, lines: ['Been a while. Come see us.', 'We miss you. Stop by soon.', 'Your card is waiting for its next stamp.'] },
};

const kindOf = (shop) => KINDS[shop.kind] || KINDS.other;
const priceFor = (shop) => (Number.isInteger(shop.avg_price) && shop.avg_price > 0 ? shop.avg_price : kindOf(shop).price);
const WINBACK_DAYS = 60;
const WINBACK_TEXT = 'We miss you. Come in this week for a bonus stamp.';
const daysFor = (shop) => (Number.isInteger(shop.remind_days) ? shop.remind_days : kindOf(shop).days);

// The next reminder for a card. Wallet only alerts when the text changes, so the wording
// rotates, and a repeat of the same wording gets an invisible mark to make it count as new.
function nextText(shop, card) {
  let text;
  if (card.stamps >= shop.stamps_required) text = `Your ${shop.reward} is waiting.`;
  else if (shop.remind_text) text = shop.remind_text;
  else {
    const { lines } = kindOf(shop);
    text = lines[(card.remind_count || 0) % lines.length];
  }
  return text === card.reminder ? `${text}​` : text;
}

module.exports = { KINDS, DAY, kindOf, daysFor, nextText, priceFor, WINBACK_DAYS, WINBACK_TEXT };
