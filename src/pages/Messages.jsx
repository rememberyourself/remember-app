import { useAuth } from '../hooks/useAuth';
import NavBar from '../components/NavBar';
import ChatView from '../components/ChatView';

// Client: the chat with the coach (v23). One conversation, no threads.
const COACH_NAME = 'Oliver';

export default function Messages() {
  const { user } = useAuth();
  return (
    <div className="min-h-dvh bg-forest-900 pt-16 pwa-safe-top">
      <NavBar />
      <div className="max-w-lg mx-auto px-4 pb-2">
        <ChatView key={user.id} clientId={user.id} me="client" partnerName={COACH_NAME} partnerSubtitle="Your coach" />
      </div>
    </div>
  );
}
