import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GiftedChat, type IMessage } from 'react-native-gifted-chat';

import { useThemedStyles } from '@/theme';

type ChatPanelProps = {
  /** Prefilled opening message for a new conversation. */
  greeting?: string;
};

/**
 * Chat panel built on `react-native-gifted-chat`: message bubbles, a
 * composer input and scroll-to-bottom. Messages are kept locally in the
 * panel so the component works standalone.
 */
export function ChatPanel({ greeting }: ChatPanelProps = {}) {
  const styles = useThemedStyles(stylesFactory);
  const [messages, setMessages] = useState<IMessage[]>(() =>
    greeting
      ? [
          {
            _id: greeting,
            text: greeting,
            createdAt: new Date(),
            user: { _id: 1, name: 'You' },
          },
        ]
      : [],
  );

  const onSend = useCallback((sentMessages: IMessage[]) => {
    setMessages((previous) => [...sentMessages, ...previous]);
  }, []);

  return (
    <View style={styles.root}>
      <GiftedChat
        messages={messages}
        onSend={onSend}
        user={{ _id: 1, name: 'You' }}
        isScrollToBottomEnabled
        // The panel sits below the tab header and the inline player/attachment
        // rows, so GiftedChat's default offset (status-bar height) under-lifts
        // and leaves the composer behind the keyboard. auto-measure the real
        // position instead of hard-coding the header height.
        keyboardAvoidingViewProps={{ automaticOffset: true }}
        textInputProps={{ placeholder: "Tell me what you'd like to hear…" }}
      />
    </View>
  );
}

const stylesFactory = () =>
  StyleSheet.create({
    root: {
      flex: 1,
    },
  });
