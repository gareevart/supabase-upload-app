"use client";
import { useParams, redirect } from "next/navigation";
import { Spin, PlaceholderContainer } from "@gravity-ui/uikit";
import { useAuth } from "@/app/contexts/AuthContext";
import { AikitChatPanel } from "@/features/chat-aikit/ui";
import "../chat-page.css";

const ChatPage = () => {
  const params = useParams<{ slug: string }>();
  const chatId = params?.slug;
  const { user, loading: isAuthLoading } = useAuth();

  if (isAuthLoading) {
    return (
      <div className="chat-page-loading">
        <Spin size="m" />
      </div>
    );
  }

  if (!user) {
    redirect("/auth");
    return null;
  }

  if (!chatId) {
    return (
      <PlaceholderContainer
        className="chat-page-not-found"
        size="l"
        direction="column"
        title="Чат не найден"
        image={{ src: '/file.svg', alt: '' }}
      />
    );
  }

  return (
    <div className="aikit-chat-page">
      <AikitChatPanel key={chatId} chatId={chatId} />
    </div>
  );
};

export default ChatPage;
