import { COMPOSE_TYPES } from '../utils/composeTypes';

// The three direct ways to write into a thread (v22). One tap opens the
// composer in that mode — video and voice with the recorder ready — instead of
// a single «Nachricht schreiben» button that hid all three behind a second step.
// v25: words in a fine gold ring, the same look as the chat input (v24).
// `tone` stays for the callers: gold (coach) a touch brighter than muted (client).

export default function ComposeButtons({ onPick, tone = 'gold', className = '' }) {
  const ring = tone === 'gold' ? 'border-gold-500/70' : 'border-gold-500/55';
  return (
    <div className={`grid grid-cols-3 gap-2 ${className}`} data-compose-buttons>
      {COMPOSE_TYPES.map(opt => (
        <button
          key={opt.type}
          type="button"
          data-compose={opt.type}
          onClick={(e) => { e.stopPropagation(); onPick(opt.type); }}
          className={`h-11 rounded-full border-[1.25px] ${ring} text-gold-500 text-sm font-medium tracking-wide hover:border-gold-500 hover:text-gold-400 transition-colors`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}
