import { COMPOSE_TYPES } from '../utils/composeTypes';

// The three direct ways to write into a thread (v22). One tap opens the
// composer in that mode — video and voice with the recorder ready — instead of
// a single «Nachricht schreiben» button that hid all three behind a second step.

export default function ComposeButtons({ onPick, tone = 'gold', className = '' }) {
  const look = tone === 'gold'
    ? 'bg-gold-500/15 hover:bg-gold-500/25 text-gold-500 border-gold-500/30 hover:border-gold-500/50 font-semibold'
    : 'bg-forest-700/40 hover:bg-forest-700/60 text-earth-300 hover:text-warm-white border-forest-600/30 hover:border-forest-600/50 font-medium';
  return (
    <div className={`grid grid-cols-3 gap-2 ${className}`} data-compose-buttons>
      {COMPOSE_TYPES.map(opt => (
        <button
          key={opt.type}
          type="button"
          data-compose={opt.type}
          onClick={(e) => { e.stopPropagation(); onPick(opt.type); }}
          className={`py-3 rounded-xl text-sm transition-all border ${look}`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}
