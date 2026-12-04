import { useState } from 'react';
import { createMessage } from '../utils/api';
import ComposeButtons from './ComposeButtons';
import MessageComposer from './MessageComposer';

// «Message to Oliver» (v22): the client writes without doing a check-in. Lands
// in the timeline as its own card with the usual thread, and is never counted
// as a check-in (see utils/checkinKinds).
const COACH_NAME = 'Oliver';

export default function MessageToCoach({ userId, onSent, className = '' }) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState(null);
  const [sent, setSent] = useState(false);

  const close = () => { setOpen(false); setType(null); };

  if (type) {
    return (
      <div className={className} data-mtc-panel>
        <MessageComposer
          key={type}
          initialType={type}
          title={`Message to ${COACH_NAME}`}
          icon="/icons/reply2-flipped.png"
          placeholder={`Your message to ${COACH_NAME}...`}
          tone="muted"
          failText="Failed to send message."
          onSend={({ type: t, text, mediaPath }) => createMessage({ userId, from: 'client', type: t, text, mediaPath })}
          onSubmitted={() => { close(); setSent(true); onSent?.(); }}
          onCancel={close}
        />
      </div>
    );
  }

  if (open) {
    return (
      <div className={`bg-forest-800 rounded-2xl p-4 border border-forest-600/40 animate-fade-in ${className}`} data-mtc-panel>
        <div className="flex items-center mb-3">
          <span className="text-warm-white text-sm font-medium">✉️ Message to {COACH_NAME}</span>
          <button onClick={close} className="ml-auto text-earth-600 text-xs hover:text-earth-400">Cancel</button>
        </div>
        <ComposeButtons tone="muted" onPick={setType} />
      </div>
    );
  }

  return (
    <div className={className}>
      <button
        onClick={() => { setOpen(true); setSent(false); }}
        data-message-to-coach
        className="w-full py-3.5 bg-forest-800 hover:bg-forest-700 text-warm-white rounded-2xl text-sm font-medium transition-all border border-forest-600/40 hover:border-gold-500/30 flex items-center justify-center gap-2"
      >
        ✉️ Message to {COACH_NAME}
      </button>
      {sent && <p className="text-center text-earth-500 text-xs mt-2">Sent to {COACH_NAME} ✓</p>}
    </div>
  );
}
