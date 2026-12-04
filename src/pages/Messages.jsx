import { useAuth } from '../hooks/useAuth';
import { useCoachProfile } from '../utils/coach';
import NavBar from '../components/NavBar';
import ChatView from '../components/ChatView';

// Client: the chat with the coach (v23). One conversation, no threads.
// v25: the header shows the coach's own profile picture.
const COACH_NAME = 'Oliver';

export default function Messages() {
  const { user } = useAuth();
  const coach = useCoachProfile();
  return (
    <div className="min-h-dvh bg-forest-900 pt-16 pwa-safe-top">
      <NavBar />
      <div className="max-w-lg mx-auto px-4 pb-2">
        <ChatView key={user.id} clientId={user.id} me="client" partnerName={COACH_NAME} partnerAvatar={coach.avatar} partnerSubtitle="Your coach" />
      </div>
    </div>
  );
}
