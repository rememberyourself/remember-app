import { sendPushToUser } from './_lib/push.mjs';
import { getAdmin, requireAuth, ownsCheckin } from './_lib/auth.mjs';

const supabase = getAdmin();

const CONVERSATION_ANALYSIS_PROMPT = `You are an experienced men's work coach analyzing a coaching conversation thread. This includes the original check-in and follow-up replies between coach and client.

Analyze the FULL conversation and return a JSON object with:
- "keyPoints" (array of strings): key themes and developments across the conversation
- "patterns" (array of strings): patterns emerging through the dialogue (shifts, resistance, openings, breakthroughs)
- "suggestedQuestions" (array of strings): next coaching questions based on how the conversation evolved
- "mood" (string): the client's evolving emotional state through the conversation
- "conversationDynamic" (string): a brief assessment of the coaching dynamic (e.g. "deepening trust", "surface-level", "breakthrough moment", "resistance softening")

Look at how the client responds to coaching input. Notice shifts between replies. Frame patterns without judgment.

Return ONLY valid JSON, no markdown fences.`;

async function transcribeMedia(fileBuffer, ext) {
  ext = ext || 'webm';
  const mimeMap = { webm: 'video/webm', mp4: 'video/mp4', m4a: 'audio/m4a', ogg: 'audio/ogg', wav: 'audio/wav', mp3: 'audio/mpeg' };
  const mime = mimeMap[ext] || 'application/octet-stream';
  const form = new FormData();
  form.append('file', new Blob([fileBuffer], { type: mime }), `recording.${ext}`);
  form.append('model', 'whisper-1');
  const resp = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${process.env.OPENAI_API_KEY}` },
    body: form,
  });
  if (!resp.ok) throw new Error(`Whisper error ${resp.status}`);
  return (await resp.json()).text;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const ctx = await requireAuth(req, res);
  if (!ctx) return;

  const { checkinId, replyFrom, replyType, replyText, reAnalyze } = req.body || {};
  if (!checkinId) {
    return res.status(400).json({ error: 'checkinId required' });
  }

  // Clients: only their own thread, only as themselves, and no re-analysis
  // (re-analysis is a paid call and belongs to the coach).
  if (ctx.user.role !== 'coach') {
    if (reAnalyze || replyFrom === 'coach') {
      return res.status(403).json({ error: 'Coach role required' });
    }
    if (!(await ownsCheckin(supabase, ctx.user.id, checkinId))) {
      return res.status(403).json({ error: 'Not your check-in' });
    }
  }

  try {
    // Re-analyze mode: skip notifications, just re-run conversation analysis
    if (reAnalyze) {
      console.log(`🔄 Re-analyzing conversation for ${checkinId}`);
      // Jump straight to conversation analysis section below
    }

    // 1. Telegram + Push notification when client replies
    else if (replyFrom === 'client') {
      const { data: checkin } = await supabase.from('checkins').select('user_id').eq('id', checkinId).single();
      const { data: user } = await supabase.from('users').select('name').eq('id', checkin?.user_id).single();
      const clientName = user?.name || 'Unknown';
      const preview = replyType === 'text' ? (replyText?.substring(0, 100) || '(empty)') : `🎥 ${replyType} message`;

      const token = process.env.TELEGRAM_BOT_TOKEN;
      if (token) {
        const message = `💬 Reply from ${clientName}\n${preview}\n📎 Check-in: ${checkinId.substring(0, 8)}...`;
        await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: '1379182535', text: message }),
        }).catch(() => {});
      }

      try {
        console.log(`🔔 Sending coach notification for reply from ${clientName}`);
        const { data: coaches, error: coachError } = await supabase.from('users').select('id').eq('role', 'coach');

        if (coachError) {
          console.error(`⚠️ Coach lookup error:`, coachError.message);
        } else if (!coaches?.length) {
          console.log(`⚠️ No coaches found in database`);
        } else {
          console.log(`📬 Found ${coaches.length} coach(es), sending notifications`);
          for (const coach of coaches) {
            try {
              const result = await sendPushToUser(supabase, coach.id, {
                title: `💬 Reply from ${clientName}`,
                body: preview,
                url: '/coach',
              });
              console.log(`✅ Push to coach ${coach.id}: sent=${result.sent}`);
            } catch (e) {
              console.error(`⚠️ Coach push failed for ${coach.id}:`, e.message);
            }
          }
        }
      } catch (e) {
        console.error(`⚠️ Coach push error:`, e.message);
      }
    }

    // Push to client when the coach replies — BEFORE the AI analysis below,
    // so the notification never depends on the analysis succeeding.
    else if (replyFrom === 'coach') {
      try {
        const { data: checkinRow } = await supabase.from('checkins').select('user_id').eq('id', checkinId).single();
        if (checkinRow?.user_id) {
          const result = await sendPushToUser(supabase, checkinRow.user_id, {
            title: 'New message from your coach',
            body: replyText?.substring(0, 100) || 'Your coach sent you a response',
            url: '/dashboard',
          });
          console.log(`✅ Push to client ${checkinRow.user_id}: sent=${result.sent}`);
        }
      } catch (e) {
        console.error(`⚠️ Client push failed:`, e.message);
      }
    }

    // 2. Conversation analysis
    const { data: checkin } = await supabase.from('checkins').select('*').eq('id', checkinId).single();
    if (!checkin) return res.status(200).json({ status: 'no checkin' });

    const { data: replies } = await supabase
      .from('replies').select('*').eq('checkin_id', checkinId).order('timestamp', { ascending: true });
    if (!replies || replies.length < 1) return res.status(200).json({ status: 'no replies' });

    let conversationText = '';
    const existingAnalysis = checkin.ai_analysis || {};
    let originalTranscript = existingAnalysis.transcript || checkin.text_note || '';

    // If original check-in has video/audio but no transcript yet, transcribe it now
    if (!originalTranscript && (checkin.media_type === 'video' || checkin.media_type === 'audio') && checkin.media_path) {
      console.log(`📝 Original check-in has ${checkin.media_type} but no transcript, transcribing...`);
      try {
        let buf;
        const r2PublicUrl = process.env.R2_PUBLIC_URL;
        if (r2PublicUrl && !checkin.media_path.startsWith('http')) {
          const mediaFileUrl = `${r2PublicUrl}/${checkin.media_path}`;
          const dlRes = await fetch(mediaFileUrl);
          if (dlRes.ok) buf = Buffer.from(await dlRes.arrayBuffer());
        } else {
          const { data: fileData } = await supabase.storage.from('uploads').download(checkin.media_path);
          if (fileData) buf = Buffer.from(await fileData.arrayBuffer());
        }
        if (buf) {
          originalTranscript = await transcribeMedia(buf, checkin.media_path.split('.').pop() || 'webm');
          console.log(`✅ Original check-in transcribed (${originalTranscript.length} chars)`);
        }
      } catch (e) {
        console.error(`⚠️ Failed to transcribe original check-in:`, e.message);
        originalTranscript = `(${checkin.media_type} — transcription failed)`;
      }
    }

    if (!originalTranscript) originalTranscript = '(no text)';
    conversationText += `[CLIENT CHECK-IN]\n${originalTranscript}\n\n`;

    if (checkin.coach_response) {
      const cr = typeof checkin.coach_response === 'string' ? JSON.parse(checkin.coach_response) : checkin.coach_response;
      if (cr.text) conversationText += `[COACH RESPONSE]\n${cr.text}\n\n`;
    }

    for (const reply of replies) {
      const role = reply.from === 'client' ? 'CLIENT REPLY' : 'COACH REPLY';
      let text = reply.text || '';

      if ((reply.type === 'video' || reply.type === 'audio') && reply.media_path && !text) {
        try {
          let buf;
          const r2PublicUrl = process.env.R2_PUBLIC_URL;
          if (r2PublicUrl && !reply.media_path.startsWith('http')) {
            const mediaUrl = `${r2PublicUrl}/${reply.media_path}`;
            const dlRes = await fetch(mediaUrl);
            if (dlRes.ok) buf = Buffer.from(await dlRes.arrayBuffer());
          } else {
            const { data: fileData } = await supabase.storage.from('uploads').download(reply.media_path);
            if (fileData) buf = Buffer.from(await fileData.arrayBuffer());
          }
          if (buf) {
            text = await transcribeMedia(buf, reply.media_path.split('.').pop() || 'webm');
          }
        } catch (e) {
          text = `(${reply.type} — transcription failed)`;
        }
      }
      conversationText += `[${role}]\n${text || '(no text)'}\n\n`;
    }

    if (conversationText.trim().length < 20) return res.status(200).json({ status: 'too short' });

    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        max_tokens: 2048,
        system: CONVERSATION_ANALYSIS_PROMPT,
        messages: [{ role: 'user', content: `Coaching conversation:\n\n${conversationText}` }],
        temperature: 0.7,
      }),
    });

    if (!resp.ok) throw new Error(`Anthropic error ${resp.status}`);
    const data = await resp.json();
    const content = data.content?.[0]?.text || '';
    const cleaned = content.replace(/^```(?:json)?\s*/m, '').replace(/\s*```$/m, '').trim();
    const analysis = JSON.parse(cleaned);

    const convAnalysis = { ...analysis, replyCount: replies.length, timestamp: new Date().toISOString() };
    await supabase.from('checkins').update({ conversation_analysis: convAnalysis }).eq('id', checkinId);
    console.log(`✅ Conversation analysis saved for ${checkinId}`);

    return res.status(200).json({ status: 'done', checkinId });
  } catch (err) {
    console.error(`❌ process-reply error:`, err.message);
    return res.status(200).json({ status: 'error', error: err.message });
  }
}

export const config = {
  maxDuration: 60,
};
