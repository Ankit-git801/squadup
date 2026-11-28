import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { Socket } from 'socket.io-client';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { DAYS, DOMAIN_LABELS, SLOTS, initials, timeAgo } from '../lib/format';
import { createWorkspaceSocket } from '../lib/socket';
import type {
  ChannelMessage,
  Profile,
  WorkspaceAttachment,
  WorkspaceChannel,
  WorkspaceDetail,
  WorkspaceMember,
  WorkspaceSummary,
} from '../types';
import { Avatar, Chip, ErrorNote, SocialLinks, Spinner } from '../components/ui';
import { Icon } from '../components/icons';

const LAST_WORKSPACE_KEY = 'squadup.lastWorkspaceId';
const NOTIFY_PREF_KEY = 'squadup.channelNotify';
const QUICK_EMOJIS = ['👍', '🚀', '🔥', '❤️', '🎉', '👀'];
const COMPOSER_EMOJIS = ['👍', '🚀', '🔥', '❤️', '🎉', '💡', '✅', '⚡', '💻', '🧠', '🙌', '👀'];
const SERVER_COLORS = ['#ffd23f', '#ff6b9d', '#3ddbd9', '#b4f04a', '#a48bff', '#ff9447'];

type NotifyMode = 'all' | 'mentions' | 'muted';

function serverColor(name: string): string {
  const hash = [...name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  return SERVER_COLORS[hash % SERVER_COLORS.length];
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function loadNotifyPrefs(): Record<string, NotifyMode> {
  try {
    return JSON.parse(localStorage.getItem(NOTIFY_PREF_KEY) || '{}') as Record<string, NotifyMode>;
  } catch {
    return {};
  }
}

function renderInlineText(text: string, members: WorkspaceMember[]): ReactNode[] {
  const memberNames = members.map((m) => m.name).filter(Boolean).sort((a, b) => b.length - a.length);
  const tokenRegex = /(`[^`\n]+`|https?:\/\/[^\s<]+|@[A-Za-z0-9_.-]+(?:\s[A-Za-z0-9_.-]+)?)/g;
  const parts: ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(<code key={idx++} className="ds-inline-code">{token.slice(1, -1)}</code>);
    } else if (token.startsWith('http://') || token.startsWith('https://')) {
      parts.push(
        <a key={idx++} className="ds-link" href={token} target="_blank" rel="noopener noreferrer">
          {token}
        </a>,
      );
    } else if (token.startsWith('@')) {
      const candidate = token.slice(1).toLowerCase();
      const matchedName = memberNames.find((n) => candidate === n.toLowerCase() || candidate.startsWith(`${n.toLowerCase()} `) || n.toLowerCase().startsWith(candidate));
      if (matchedName) {
        const consumed = `@${matchedName}`;
        parts.push(<span key={idx++} className="ds-mention">{consumed}</span>);
        last = match.index + Math.min(token.length, consumed.length);
        tokenRegex.lastIndex = last;
        continue;
      }
      parts.push(<span key={idx++} className="ds-mention">{token}</span>);
    }
    last = match.index + token.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

function CodeBlock({ code, lang }: { code: string; lang?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="ds-code-block">
      <div className="ds-code-head">
        <span>{lang || 'code'}</span>
        <button
          type="button"
          className="ds-mini-btn"
          onClick={() => {
            navigator.clipboard?.writeText(code).catch(() => {});
            setCopied(true);
            setTimeout(() => setCopied(false), 1400);
          }}
        >
          <Icon name="copy" size={12} /> {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre><code>{code}</code></pre>
    </div>
  );
}

function MessageBody({ body, members }: { body: string; members: WorkspaceMember[] }) {
  const segments = body.split(/(```[\s\S]*?```)/g);
  return (
    <div className="ds-msg-body">
      {segments.map((seg, i) => {
        if (seg.startsWith('```') && seg.endsWith('```') && seg.length >= 6) {
          const inner = seg.slice(3, -3);
          const nl = inner.indexOf('\n');
          const lang = nl > -1 ? inner.slice(0, nl).trim() : '';
          const code = nl > -1 ? inner.slice(nl + 1) : inner;
          return <CodeBlock key={i} code={code} lang={lang} />;
        }
        return (
          <span key={i} style={{ whiteSpace: 'pre-wrap' }}>
            {renderInlineText(seg, members)}
          </span>
        );
      })}
    </div>
  );
}

export function SquadSpacePage() {
  const { workspaceId: paramWorkspaceId } = useParams();
  const navigate = useNavigate();
  const { token, user } = useAuth();

  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceDetail | null>(null);
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChannelMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);

  // Panel visibility & responsive drawers
  const [showMembers, setShowMembers] = useState(true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [mobileMembersOpen, setMobileMembersOpen] = useState(false);
  const [defaultCatOpen, setDefaultCatOpen] = useState(true);
  const [customCatOpen, setCustomCatOpen] = useState(true);

  // Header controls: Search, Notifications, Channel Options
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [notifyPrefs, setNotifyPrefs] = useState<Record<string, NotifyMode>>(loadNotifyPrefs);
  const [showNotifyMenu, setShowNotifyMenu] = useState(false);
  const [showChannelOptions, setShowChannelOptions] = useState(false);

  // Composer & interactions
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<ChannelMessage | null>(null);
  const [mentions, setMentions] = useState<string[]>([]);
  const [showMentionPicker, setShowMentionPicker] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [reactingMessageId, setReactingMessageId] = useState<string | null>(null);
  const [attachMode, setAttachMode] = useState<'none' | 'menu' | 'link' | 'snippet' | 'file'>('none');
  const [attachTitle, setAttachTitle] = useState('');
  const [attachUrl, setAttachUrl] = useState('');
  const [attachLang, setAttachLang] = useState('ts');
  const [attachCode, setAttachCode] = useState('');
  const [fileAttachment, setFileAttachment] = useState<{ filename: string; mimeType: string; size: number; preview: string } | null>(null);
  const [sending, setSending] = useState(false);

  // Message editing
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState('');

  // Typing users in current channel
  const [typingUsers, setTypingUsers] = useState<Record<string, string>>({});

  // Modals: Join Team, Create Channel, Edit Channel, Workspace Settings, Member Profile
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  const [showNewChannel, setShowNewChannel] = useState(false);
  const [newChannelName, setNewChannelName] = useState('');
  const [newChannelDesc, setNewChannelDesc] = useState('');
  const [editingChannel, setEditingChannel] = useState<WorkspaceChannel | null>(null);
  const [editChannelName, setEditChannelName] = useState('');
  const [editChannelDesc, setEditChannelDesc] = useState('');
  const [showWorkspaceSettings, setShowWorkspaceSettings] = useState(false);
  const [wsNameDraft, setWsNameDraft] = useState('');
  const [wsDescDraft, setWsDescDraft] = useState('');

  const [selectedMember, setSelectedMember] = useState<WorkspaceMember | null>(null);
  const [memberProfile, setMemberProfile] = useState<Profile | null>(null);
  const [memberProfileLoading, setMemberProfileLoading] = useState(false);

  const socketRef = useRef<Socket | null>(null);
  const activeWsIdRef = useRef<string | null>(null);
  const activeChIdRef = useRef<string | null>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const selectedWorkspaceId = useMemo(() => {
    if (paramWorkspaceId && workspaces.some((w) => w.id === paramWorkspaceId)) return paramWorkspaceId;
    try {
      const saved = localStorage.getItem(LAST_WORKSPACE_KEY);
      if (saved && workspaces.some((w) => w.id === saved)) return saved;
    } catch {
      // ignore
    }
    return workspaces[0]?.id ?? null;
  }, [paramWorkspaceId, workspaces]);

  activeWsIdRef.current = selectedWorkspaceId;
  activeChIdRef.current = activeChannelId;

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => clearTimeout(t);
  }, [searchQuery]);

  const loadWorkspaces = useCallback(async () => {
    setListLoading(true);
    try {
      const res = await api<{ items: WorkspaceSummary[] }>('/workspaces');
      setWorkspaces(res.items);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setListLoading(false);
    }
  }, []);

  useEffect(() => {
    loadWorkspaces();
  }, [loadWorkspaces]);

  // Load workspace detail on switch
  useEffect(() => {
    if (!selectedWorkspaceId) {
      setActiveWorkspace(null);
      setActiveChannelId(null);
      setMessages([]);
      return;
    }
    try {
      localStorage.setItem(LAST_WORKSPACE_KEY, selectedWorkspaceId);
    } catch {
      // ignore
    }
    let cancelled = false;
    setError(null);
    setSearchQuery('');
    setDebouncedSearch('');
    setShowChannelOptions(false);
    setShowNotifyMenu(false);
    api<WorkspaceDetail>(`/workspaces/${selectedWorkspaceId}`)
      .then((detail) => {
        if (cancelled) return;
        setActiveWorkspace(detail);
        setWsNameDraft(detail.name);
        setWsDescDraft(detail.description);
        setActiveChannelId((current) => {
          if (current && detail.channels.some((c) => c.id === current)) return current;
          return detail.channels.find((c) => c.name === 'general')?.id ?? detail.channels[0]?.id ?? null;
        });
        socketRef.current?.emit('workspace:join', { workspaceId: selectedWorkspaceId });
      })
      .catch((err) => !cancelled && setError(errorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [selectedWorkspaceId]);

  // Load messages for active channel + optional search query
  useEffect(() => {
    if (!selectedWorkspaceId || !activeChannelId) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    setMessagesLoading(true);
    setTypingUsers({});
    setReplyTo(null);
    setEditingId(null);
    setReactingMessageId(null);
    const qs = debouncedSearch ? `?q=${encodeURIComponent(debouncedSearch)}` : '';
    api<{ items: ChannelMessage[] }>(`/workspaces/${selectedWorkspaceId}/channels/${activeChannelId}/messages${qs}`)
      .then((res) => {
        if (cancelled) return;
        setMessages(res.items);
        if (!debouncedSearch) {
          setWorkspaces((prev) => prev.map((w) => {
            if (w.id !== selectedWorkspaceId) return w;
            const nextChannels = w.channels.map((c) => (c.id === activeChannelId ? { ...c, unreadCount: 0 } : c));
            return { ...w, channels: nextChannels, unreadCount: nextChannels.reduce((s, c) => s + c.unreadCount, 0) };
          }));
          setActiveWorkspace((prev) => prev && prev.id === selectedWorkspaceId
            ? { ...prev, channels: prev.channels.map((c) => (c.id === activeChannelId ? { ...c, unreadCount: 0 } : c)) }
            : prev);
        }
      })
      .catch((err) => !cancelled && setError(errorMessage(err)))
      .finally(() => !cancelled && setMessagesLoading(false));
    return () => {
      cancelled = true;
    };
  }, [selectedWorkspaceId, activeChannelId, debouncedSearch]);

  useEffect(() => {
    if (!debouncedSearch) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, activeChannelId, debouncedSearch]);

  // Real-time Socket.IO connection
  useEffect(() => {
    if (!token) return;
    const socket = createWorkspaceSocket(token);
    socketRef.current = socket;

    socket.on('connect', () => setSocketConnected(true));
    socket.on('disconnect', () => setSocketConnected(false));

    socket.on('workspace:presence', ({ workspaceId, onlineUserIds }: { workspaceId: string; onlineUserIds: string[] }) => {
      setActiveWorkspace((prev) => (prev && prev.id === workspaceId ? { ...prev, onlineUserIds } : prev));
    });

    socket.on('channel:message', ({ workspaceId, channelId, message }: { workspaceId: string; channelId: string; message: ChannelMessage }) => {
      if (workspaceId === activeWsIdRef.current && channelId === activeChIdRef.current) {
        setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
        if (message.senderId !== user?.id) {
          api(`/workspaces/${workspaceId}/channels/${channelId}/read`, { method: 'POST' }).catch(() => {});
        }
      } else if (message.senderId !== user?.id) {
        setWorkspaces((prev) => prev.map((w) => {
          if (w.id !== workspaceId) return w;
          const nextChannels = w.channels.map((c) => (c.id === channelId ? { ...c, unreadCount: c.unreadCount + 1 } : c));
          return { ...w, channels: nextChannels, unreadCount: nextChannels.reduce((s, c) => s + c.unreadCount, 0) };
        }));
        setActiveWorkspace((prev) => (prev && prev.id === workspaceId
          ? { ...prev, channels: prev.channels.map((c) => (c.id === channelId ? { ...c, unreadCount: c.unreadCount + 1 } : c)) }
          : prev));
      }
      setTypingUsers((prev) => {
        if (!prev[message.senderId]) return prev;
        const copy = { ...prev };
        delete copy[message.senderId];
        return copy;
      });
    });

    socket.on('channel:message_updated', ({ workspaceId, channelId, message }: { workspaceId: string; channelId: string; message: ChannelMessage }) => {
      if (workspaceId === activeWsIdRef.current && channelId === activeChIdRef.current) {
        setMessages((prev) => prev.map((m) => (m.id === message.id ? message : m)));
      }
    });

    socket.on('channel:message_deleted', ({ workspaceId, channelId, messageId, deletedAt }: { workspaceId: string; channelId: string; messageId: string; deletedAt: string }) => {
      if (workspaceId === activeWsIdRef.current && channelId === activeChIdRef.current) {
        setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, body: '', attachments: [], mentions: [], reactions: {}, deletedAt } : m)));
      }
    });

    socket.on('channel:reaction', ({ workspaceId, channelId, messageId, reactions }: { workspaceId: string; channelId: string; messageId: string; reactions: Record<string, string[]> }) => {
      if (workspaceId === activeWsIdRef.current && channelId === activeChIdRef.current) {
        setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, reactions } : m)));
      }
    });

    socket.on('channel:typing', ({ workspaceId, channelId, userId, name, isTyping }: { workspaceId: string; channelId: string; userId: string; name: string; isTyping: boolean }) => {
      if (workspaceId !== activeWsIdRef.current || channelId !== activeChIdRef.current || userId === user?.id) return;
      setTypingUsers((prev) => {
        const next = { ...prev };
        if (isTyping) next[userId] = name;
        else delete next[userId];
        return next;
      });
    });

    socket.on('channel:created', ({ workspaceId, channel }: { workspaceId: string; channel: WorkspaceChannel }) => {
      setWorkspaces((prev) => prev.map((w) => (w.id === workspaceId ? { ...w, channels: [...w.channels, channel] } : w)));
      setActiveWorkspace((prev) => (prev && prev.id === workspaceId && !prev.channels.some((c) => c.id === channel.id)
        ? { ...prev, channels: [...prev.channels, channel] }
        : prev));
    });

    socket.on('channel:updated', ({ workspaceId, channel }: { workspaceId: string; channel: WorkspaceChannel }) => {
      setWorkspaces((prev) => prev.map((w) => (w.id === workspaceId ? { ...w, channels: w.channels.map((c) => (c.id === channel.id ? { ...c, ...channel } : c)) } : w)));
      setActiveWorkspace((prev) => (prev && prev.id === workspaceId
        ? { ...prev, channels: prev.channels.map((c) => (c.id === channel.id ? { ...c, ...channel } : c)) }
        : prev));
    });

    socket.on('channel:deleted', ({ workspaceId, channelId }: { workspaceId: string; channelId: string }) => {
      setWorkspaces((prev) => prev.map((w) => (w.id === workspaceId ? { ...w, channels: w.channels.filter((c) => c.id !== channelId) } : w)));
      setActiveWorkspace((prev) => {
        if (!prev || prev.id !== workspaceId) return prev;
        const remaining = prev.channels.filter((c) => c.id !== channelId);
        if (activeChIdRef.current === channelId) {
          setActiveChannelId(remaining.find((c) => c.name === 'general')?.id ?? remaining[0]?.id ?? null);
        }
        return { ...prev, channels: remaining };
      });
    });

    socket.on('workspace:updated', ({ workspaceId, name, description }: { workspaceId: string; name: string; description: string }) => {
      setWorkspaces((prev) => prev.map((w) => (w.id === workspaceId ? { ...w, name, description } : w)));
      setActiveWorkspace((prev) => (prev && prev.id === workspaceId ? { ...prev, name, description } : prev));
    });

    socket.on('workspace:member_joined', ({ workspaceId }: { workspaceId: string }) => {
      if (workspaceId === activeWsIdRef.current) {
        api<WorkspaceDetail>(`/workspaces/${workspaceId}`).then(setActiveWorkspace).catch(() => {});
      }
      loadWorkspaces();
    });

    socket.on('workspace:member_removed', ({ workspaceId }: { workspaceId: string }) => {
      if (workspaceId === activeWsIdRef.current) {
        api<WorkspaceDetail>(`/workspaces/${workspaceId}`).then(setActiveWorkspace).catch(() => {});
      }
      loadWorkspaces();
    });

    socket.on('workspace:granted', () => loadWorkspaces());

    socket.on('workspace:revoked', ({ workspaceId }: { workspaceId: string }) => {
      setWorkspaces((prev) => prev.filter((w) => w.id !== workspaceId));
      if (activeWsIdRef.current === workspaceId) {
        setActiveWorkspace(null);
        setMessages([]);
        setError('Your access to this workspace was revoked.');
        navigate('/space', { replace: true });
      }
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [token, user?.id, loadWorkspaces, navigate]);

  const activeChannel = useMemo(
    () => activeWorkspace?.channels.find((c) => c.id === activeChannelId) ?? null,
    [activeWorkspace, activeChannelId],
  );

  const defaultChannels = useMemo(
    () => (activeWorkspace?.channels ?? []).filter((c) => c.isDefault),
    [activeWorkspace],
  );
  const customChannels = useMemo(
    () => (activeWorkspace?.channels ?? []).filter((c) => !c.isDefault),
    [activeWorkspace],
  );

  const canPostHere = Boolean(activeWorkspace && activeChannel && (activeChannel.name !== 'announcements' || activeWorkspace.isLeader));

  function setChannelNotify(channelId: string, mode: NotifyMode) {
    const next = { ...notifyPrefs, [channelId]: mode };
    setNotifyPrefs(next);
    try {
      localStorage.setItem(NOTIFY_PREF_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    setShowNotifyMenu(false);
  }

  function selectWorkspace(id: string) {
    setMobileNavOpen(false);
    navigate(`/space/${id}`);
  }

  function handleDraftChange(val: string) {
    setDraft(val);
    if (val.endsWith('@')) setShowMentionPicker(true);
    if (!selectedWorkspaceId || !activeChannelId) return;
    socketRef.current?.emit('typing:start', { workspaceId: selectedWorkspaceId, channelId: activeChannelId });
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => {
      socketRef.current?.emit('typing:stop', { workspaceId: selectedWorkspaceId, channelId: activeChannelId });
    }, 1800);
  }

  function insertMention(member: WorkspaceMember) {
    setDraft((prev) => `${prev.replace(/@$/, '')}@${member.name} `);
    setMentions((prev) => (prev.includes(member.userId) ? prev : [...prev, member.userId]));
    setShowMentionPicker(false);
  }

  function handleFilePicked(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 50_000) {
      setError('File attachment previews support files up to 50 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result.slice(0, 16000) : '';
      setFileAttachment({
        filename: file.name,
        mimeType: file.type || 'text/plain',
        size: file.size,
        preview: content,
      });
      setAttachMode('file');
      if (!draft.trim()) setDraft(`Shared file: ${file.name}`);
    };
    reader.readAsText(file);
  }

  async function sendMessage(event: FormEvent) {
    event.preventDefault();
    if (!selectedWorkspaceId || !activeChannelId || !draft.trim() || !canPostHere) return;

    const attachments: WorkspaceAttachment[] = [];
    if (attachMode === 'link' && attachTitle.trim() && attachUrl.trim()) {
      attachments.push({ type: 'link', title: attachTitle.trim(), url: attachUrl.trim() });
    } else if (attachMode === 'snippet' && attachTitle.trim() && attachCode.trim()) {
      attachments.push({ type: 'snippet', title: attachTitle.trim(), language: attachLang.trim() || 'text', code: attachCode });
    } else if (attachMode === 'file' && fileAttachment) {
      attachments.push({ type: 'file', ...fileAttachment });
    }

    setSending(true);
    setError(null);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    socketRef.current?.emit('typing:stop', { workspaceId: selectedWorkspaceId, channelId: activeChannelId });
    try {
      const sent = await api<ChannelMessage>(`/workspaces/${selectedWorkspaceId}/channels/${activeChannelId}/messages`, {
        body: {
          body: draft.trim(),
          replyToId: replyTo?.id ?? null,
          mentions,
          attachments,
        },
      });
      setMessages((prev) => (prev.some((m) => m.id === sent.id) ? prev : [...prev, sent]));
      setDraft('');
      setReplyTo(null);
      setMentions([]);
      setShowEmojiPicker(false);
      setShowMentionPicker(false);
      setAttachMode('none');
      setAttachTitle('');
      setAttachUrl('');
      setAttachCode('');
      setFileAttachment(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSending(false);
    }
  }

  async function toggleReaction(messageId: string, emoji: string) {
    if (!selectedWorkspaceId || !activeChannelId) return;
    setReactingMessageId(null);
    try {
      const res = await api<{ messageId: string; reactions: Record<string, string[]> }>(
        `/workspaces/${selectedWorkspaceId}/channels/${activeChannelId}/messages/${messageId}/reactions`,
        { body: { emoji } },
      );
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, reactions: res.reactions } : m)));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function saveEdit(messageId: string) {
    if (!selectedWorkspaceId || !activeChannelId || !editBody.trim()) return;
    try {
      const updated = await api<ChannelMessage>(`/workspaces/${selectedWorkspaceId}/channels/${activeChannelId}/messages/${messageId}`, {
        method: 'PATCH',
        body: { body: editBody.trim() },
      });
      setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      setEditingId(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function deleteMessage(messageId: string) {
    if (!selectedWorkspaceId || !activeChannelId) return;
    try {
      await api(`/workspaces/${selectedWorkspaceId}/channels/${activeChannelId}/messages/${messageId}`, { method: 'DELETE' });
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, body: '', attachments: [], mentions: [], reactions: {}, deletedAt: new Date().toISOString() } : m)));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function createChannel(event: FormEvent) {
    event.preventDefault();
    if (!selectedWorkspaceId || !newChannelName.trim()) return;
    try {
      const ch = await api<WorkspaceChannel>(`/workspaces/${selectedWorkspaceId}/channels`, {
        body: { name: newChannelName.trim(), description: newChannelDesc.trim() },
      });
      setNewChannelName('');
      setNewChannelDesc('');
      setShowNewChannel(false);
      setCustomCatOpen(true);
      setActiveChannelId(ch.id);
      setActiveWorkspace((prev) => (prev && !prev.channels.some((c) => c.id === ch.id) ? { ...prev, channels: [...prev.channels, ch] } : prev));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function saveChannelEdit(event: FormEvent) {
    event.preventDefault();
    if (!selectedWorkspaceId || !editingChannel) return;
    try {
      const updated = await api<WorkspaceChannel>(`/workspaces/${selectedWorkspaceId}/channels/${editingChannel.id}`, {
        method: 'PATCH',
        body: { name: editChannelName.trim(), description: editChannelDesc.trim() },
      });
      setActiveWorkspace((prev) => (prev ? { ...prev, channels: prev.channels.map((c) => (c.id === updated.id ? { ...c, ...updated } : c)) } : prev));
      setEditingChannel(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function removeChannel(channelId: string) {
    if (!selectedWorkspaceId) return;
    try {
      await api(`/workspaces/${selectedWorkspaceId}/channels/${channelId}`, { method: 'DELETE' });
      setShowChannelOptions(false);
      setActiveWorkspace((prev) => {
        if (!prev) return prev;
        const remaining = prev.channels.filter((c) => c.id !== channelId);
        if (activeChannelId === channelId) {
          setActiveChannelId(remaining.find((c) => c.name === 'general')?.id ?? remaining[0]?.id ?? null);
        }
        return { ...prev, channels: remaining };
      });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function saveWorkspaceSettings(event: FormEvent) {
    event.preventDefault();
    if (!selectedWorkspaceId || !wsNameDraft.trim()) return;
    try {
      const updated = await api<{ name: string; description: string }>(`/workspaces/${selectedWorkspaceId}`, {
        method: 'PATCH',
        body: { name: wsNameDraft.trim(), description: wsDescDraft.trim() },
      });
      setActiveWorkspace((prev) => (prev ? { ...prev, name: updated.name, description: updated.description } : prev));
      setWorkspaces((prev) => prev.map((w) => (w.id === selectedWorkspaceId ? { ...w, name: updated.name, description: updated.description } : w)));
      setShowWorkspaceSettings(false);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function joinByTeamCode(event: FormEvent) {
    event.preventDefault();
    if (!joinCode.trim()) return;
    setJoinBusy(true);
    setJoinError(null);
    try {
      const res = await api<{ workspaceId?: string }>('/teams/join', { body: { code: joinCode.trim().toUpperCase() } });
      setShowJoinModal(false);
      setJoinCode('');
      await loadWorkspaces();
      if (res.workspaceId) navigate(`/space/${res.workspaceId}`);
    } catch (err) {
      setJoinError(errorMessage(err));
    } finally {
      setJoinBusy(false);
    }
  }

  async function openMemberProfile(member: WorkspaceMember) {
    setSelectedMember(member);
    setMemberProfile(null);
    setMemberProfileLoading(true);
    try {
      const profile = await api<Profile>(`/users/${member.userId}`);
      setMemberProfile(profile);
    } catch {
      // keep basic member details if fetch fails
    } finally {
      setMemberProfileLoading(false);
    }
  }

  async function removeMember(memberId: string) {
    if (!activeWorkspace) return;
    try {
      await api(`/teams/${activeWorkspace.teamId}/members/${memberId}`, { method: 'DELETE' });
      setActiveWorkspace((prev) => (prev ? { ...prev, members: prev.members.filter((m) => m.userId !== memberId) } : prev));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function leaveWorkspace() {
    if (!activeWorkspace) return;
    try {
      await api(`/teams/${activeWorkspace.teamId}/leave`, { method: 'POST' });
      const removedId = activeWorkspace.id;
      setWorkspaces((prev) => prev.filter((w) => w.id !== removedId));
      setActiveWorkspace(null);
      navigate('/space', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  // Group members into Team Leader, Online Members, Offline Members
  const onlineSet = new Set(activeWorkspace?.onlineUserIds ?? []);
  const leaderMember = (activeWorkspace?.members ?? []).find((m) => m.isLeader) ?? null;
  const nonLeaders = (activeWorkspace?.members ?? []).filter((m) => !m.isLeader);
  const onlineNonLeaders = nonLeaders.filter((m) => onlineSet.has(m.userId));
  const offlineNonLeaders = nonLeaders.filter((m) => !onlineSet.has(m.userId));
  const typingNames = Object.values(typingUsers);

  const renderServerRail = () => (
    <nav className="ds-rail" aria-label="Project workspaces">
      <Link to="/" className="ds-rail-btn ds-rail-home" title="Back to SquadUp Projects">
        <img src="/favicon.svg" alt="SquadUp" width={28} height={28} />
      </Link>
      <div className="ds-rail-sep" />
      <div className="ds-rail-list">
        {workspaces.map((w) => {
          const active = w.id === selectedWorkspaceId;
          return (
            <div key={w.id} className={`ds-rail-item${active ? ' active' : ''}`}>
              <span className="ds-rail-pill" />
              <button
                type="button"
                className="ds-rail-avatar"
                style={{ background: serverColor(w.name) }}
                title={`${w.name} (${w.isLeader ? 'Leader' : 'Member'})`}
                aria-label={w.name}
                onClick={() => selectWorkspace(w.id)}
              >
                {initials(w.name)}
              </button>
              {w.unreadCount > 0 && <span className="ds-rail-badge">{w.unreadCount > 99 ? '99+' : w.unreadCount}</span>}
            </div>
          );
        })}
      </div>
      <div className="ds-rail-sep" />
      <Link to="/projects/new" className="ds-rail-btn ds-rail-action" title="Create project" aria-label="Create project">
        <Icon name="plus" size={20} />
      </Link>
      <button type="button" className="ds-rail-btn ds-rail-action" title="Join project with code" aria-label="Join project" onClick={() => setShowJoinModal(true)}>
        <Icon name="compass" size={20} />
      </button>
      <div className="ds-rail-bottom">
        <Link to="/concierge" className="ds-rail-btn ds-rail-util" title="AI Concierge" aria-label="AI Concierge">
          <Icon name="spark" size={18} />
        </Link>
        <Link to="/inbox" className="ds-rail-btn ds-rail-util" title="Inbox" aria-label="Inbox">
          <Icon name="inbox" size={18} />
        </Link>
      </div>
    </nav>
  );

  const renderChannelItem = (ch: WorkspaceChannel) => {
    const selected = ch.id === activeChannelId;
    const isMuted = notifyPrefs[ch.id] === 'muted';
    return (
      <div key={ch.id} className={`ds-ch-row${selected ? ' active' : ''}${ch.unreadCount > 0 && !selected ? ' unread' : ''}`}>
        <button
          type="button"
          className="ds-ch-btn"
          title={ch.description || `#${ch.name}`}
          onClick={() => {
            setActiveChannelId(ch.id);
            setMobileNavOpen(false);
          }}
        >
          <Icon name="hash" size={15} />
          <span className="ds-ch-name">{ch.name}</span>
          {isMuted && <span className="ds-muted-tag">muted</span>}
          {ch.unreadCount > 0 && !selected && <span className="ds-ch-badge">{ch.unreadCount}</span>}
        </button>
        {activeWorkspace?.isLeader && (
          <div className="ds-ch-actions">
            <button
              type="button"
              className="ds-icon-btn"
              title={`Edit #${ch.name}`}
              aria-label={`Edit #${ch.name}`}
              onClick={() => {
                setEditingChannel(ch);
                setEditChannelName(ch.name);
                setEditChannelDesc(ch.description);
              }}
            >
              <Icon name="edit" size={12} />
            </button>
            {ch.name !== 'general' && (
              <button
                type="button"
                className="ds-icon-btn"
                title={`Delete #${ch.name}`}
                aria-label={`Delete #${ch.name}`}
                onClick={() => removeChannel(ch.id)}
              >
                <Icon name="trash" size={12} />
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderMemberItem = (m: WorkspaceMember) => {
    const isOnline = onlineSet.has(m.userId);
    const resp = m.isLeader
      ? 'Team Leader · Workspace Admin'
      : `${m.role}${m.skills?.length ? ` · ${m.skills.slice(0, 2).join(', ')}` : ''}`;
    return (
      <div
        key={m.userId}
        className={`ds-member${isOnline ? '' : ' offline'}`}
        role="button"
        tabIndex={0}
        onClick={() => openMemberProfile(m)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openMemberProfile(m);
          }
        }}
      >
        <div className="ds-member-av">
          <Avatar name={m.name} size={34} />
          <span className={`ds-dot${isOnline ? ' online' : ''}`} title={isOnline ? 'Online' : 'Offline'} />
        </div>
        <div className="ds-member-info">
          <div className="ds-member-name">
            <span>{m.name}</span>
            {m.isLeader && <span className="ds-leader-tag">LEAD</span>}
          </div>
          <div className="ds-member-resp" title={resp}>{resp}</div>
          {(m.githubUrl || m.linkedinUrl) && (
            <div className="ds-member-links" onClick={(e) => e.stopPropagation()}>
              {m.githubUrl && (
                <a href={m.githubUrl} target="_blank" rel="noopener noreferrer" title="GitHub" aria-label={`${m.name} GitHub`}>
                  <Icon name="github" size={13} />
                </a>
              )}
              {m.linkedinUrl && (
                <a href={m.linkedinUrl} target="_blank" rel="noopener noreferrer" title="LinkedIn" aria-label={`${m.name} LinkedIn`}>
                  <Icon name="linkedin" size={13} />
                </a>
              )}
            </div>
          )}
        </div>
        {activeWorkspace?.isLeader && !m.isLeader && (
          <button
            type="button"
            className="ds-icon-btn"
            title={`Remove ${m.name}`}
            aria-label={`Remove ${m.name}`}
            onClick={(e) => {
              e.stopPropagation();
              removeMember(m.userId);
            }}
          >
            <Icon name="trash" size={12} />
          </button>
        )}
      </div>
    );
  };

  if (listLoading && workspaces.length === 0) {
    return (
      <div className="ds-app ds-center">
        <Spinner label="Loading SquadSpace" />
      </div>
    );
  }

  if (workspaces.length === 0) {
    return (
      <div className="ds-app">
        {renderServerRail()}
        <main className="ds-empty-stage">
          <div className="ds-empty-card">
            <div className="ds-empty-icon"><Icon name="hash" size={32} /></div>
            <h1>Welcome to SquadSpace</h1>
            <p>No workspaces yet. Create a project or join a team to get started.</p>
            <div className="row-wrap" style={{ justifyContent: 'center', marginTop: 8 }}>
              <Link className="btn" to="/">Explore Projects</Link>
              <Link className="btn btn-primary" to="/projects/new">Create Project</Link>
              <button type="button" className="btn" onClick={() => setShowJoinModal(true)}>Join a Team</button>
            </div>
          </div>
        </main>
        {showJoinModal && (
          <div className="ds-modal-backdrop" onClick={() => setShowJoinModal(false)}>
            <form className="ds-modal" onSubmit={joinByTeamCode} onClick={(e) => e.stopPropagation()}>
              <div className="spread">
                <h2>Join a team</h2>
                <button type="button" className="ds-icon-btn" onClick={() => setShowJoinModal(false)}><Icon name="x" size={16} /></button>
              </div>
              <p className="muted small">Enter the 8-character invite code shared by a teammate.</p>
              <input className="ds-input" placeholder="e.g. ABCD2345" value={joinCode} onChange={(e) => setJoinCode(e.target.value.toUpperCase())} maxLength={12} required />
              {joinError && <ErrorNote message={joinError} />}
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-small" onClick={() => setShowJoinModal(false)}>Cancel</button>
                <button className="btn btn-small btn-primary" disabled={joinBusy}>{joinBusy ? 'Joining...' : 'Join Workspace'}</button>
              </div>
            </form>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="ds-app">
      {/* Mobile Drawer Backdrop */}
      {(mobileNavOpen || mobileMembersOpen) && (
        <div
          className="ds-drawer-backdrop"
          onClick={() => {
            setMobileNavOpen(false);
            setMobileMembersOpen(false);
          }}
        />
      )}

      {/* Left Navigation Group: Panel 1 (Server Rail) + Panel 2 (Channel Sidebar) */}
      <div className={`ds-nav-group${mobileNavOpen ? ' open' : ''}`}>
        {renderServerRail()}

        {activeWorkspace && (
          <aside className="ds-channels" aria-label="Workspace channels">
            <header className="ds-ws-head">
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="ds-ws-title" title={activeWorkspace.name}>{activeWorkspace.name}</div>
                <div className="ds-ws-sub">
                  <span>{DOMAIN_LABELS[activeWorkspace.domain] ?? activeWorkspace.domain}</span>
                  <span>·</span>
                  <span style={{ color: activeWorkspace.isLeader ? 'var(--yellow)' : 'inherit' }}>
                    {activeWorkspace.isLeader ? 'Team Leader' : activeWorkspace.role}
                  </span>
                </div>
              </div>
              {activeWorkspace.isLeader && (
                <button
                  type="button"
                  className="ds-icon-btn"
                  title="Workspace settings"
                  aria-label="Workspace settings"
                  onClick={() => setShowWorkspaceSettings((v) => !v)}
                >
                  <Icon name="settings" size={15} />
                </button>
              )}
            </header>

            {showWorkspaceSettings && activeWorkspace.isLeader && (
              <form className="ds-inline-form" onSubmit={saveWorkspaceSettings}>
                <strong className="small">Workspace settings</strong>
                <input className="ds-input" value={wsNameDraft} onChange={(e) => setWsNameDraft(e.target.value)} maxLength={100} required />
                <textarea className="ds-input" rows={2} value={wsDescDraft} onChange={(e) => setWsDescDraft(e.target.value)} maxLength={500} placeholder="Workspace description" />
                <div className="row">
                  <button className="btn btn-small btn-primary">Save</button>
                  <button type="button" className="btn btn-small" onClick={() => setShowWorkspaceSettings(false)}>Cancel</button>
                </div>
              </form>
            )}

            <div className="ds-ch-scroll">
              {/* Default Text Channels Category */}
              <div className="ds-cat">
                <button type="button" className="ds-cat-head" onClick={() => setDefaultCatOpen((v) => !v)}>
                  <Icon name={defaultCatOpen ? 'chevronDown' : 'chevronRight'} size={12} />
                  <span>TEXT CHANNELS</span>
                </button>
                {defaultCatOpen && <div className="ds-cat-list">{defaultChannels.map(renderChannelItem)}</div>}
              </div>

              {/* Custom Project Channels Category */}
              <div className="ds-cat">
                <div className="ds-cat-row">
                  <button type="button" className="ds-cat-head grow" onClick={() => setCustomCatOpen((v) => !v)}>
                    <Icon name={customCatOpen ? 'chevronDown' : 'chevronRight'} size={12} />
                    <span>PROJECT CHANNELS</span>
                  </button>
                  {activeWorkspace.isLeader && (
                    <button
                      type="button"
                      className="ds-icon-btn"
                      title="Create channel"
                      aria-label="Create channel"
                      onClick={() => setShowNewChannel((v) => !v)}
                    >
                      <Icon name="plus" size={13} />
                    </button>
                  )}
                </div>

                {showNewChannel && activeWorkspace.isLeader && (
                  <form className="ds-inline-form" onSubmit={createChannel}>
                    <input className="ds-input" value={newChannelName} onChange={(e) => setNewChannelName(e.target.value)} placeholder="e.g. frontend, ai-ml" maxLength={32} required />
                    <input className="ds-input" value={newChannelDesc} onChange={(e) => setNewChannelDesc(e.target.value)} placeholder="Channel description" maxLength={200} />
                    <div className="row">
                      <button className="btn btn-small btn-primary">Create</button>
                      <button type="button" className="btn btn-small" onClick={() => setShowNewChannel(false)}>Cancel</button>
                    </div>
                  </form>
                )}

                {customCatOpen && (
                  <div className="ds-cat-list">
                    {customChannels.length === 0 ? (
                      <div className="ds-ch-empty">
                        {activeWorkspace.isLeader ? 'Click + to add #frontend, #backend, #pitch...' : 'No custom channels yet'}
                      </div>
                    ) : customChannels.map(renderChannelItem)}
                  </div>
                )}
              </div>

              {editingChannel && activeWorkspace.isLeader && (
                <form className="ds-inline-form" onSubmit={saveChannelEdit}>
                  <strong className="small">Edit #{editingChannel.name}</strong>
                  {editingChannel.name !== 'general' && (
                    <input className="ds-input" value={editChannelName} onChange={(e) => setEditChannelName(e.target.value)} maxLength={32} required />
                  )}
                  <input className="ds-input" value={editChannelDesc} onChange={(e) => setEditChannelDesc(e.target.value)} maxLength={200} placeholder="Description" />
                  <div className="row">
                    <button className="btn btn-small btn-primary">Save</button>
                    <button type="button" className="btn btn-small" onClick={() => setEditingChannel(null)}>Cancel</button>
                  </div>
                </form>
              )}
            </div>

            {/* Discord-style Current User Strip */}
            <footer className="ds-user-bar">
              {user && (
                <Link to="/profile" className="ds-user-pill" title="Open my profile">
                  <div className="ds-member-av">
                    <Avatar name={user.name} size={32} />
                    <span className={`ds-dot${socketConnected ? ' online' : ''}`} />
                  </div>
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div className="ds-user-name">{user.name}</div>
                    <div className="ds-user-status">{socketConnected ? 'Online · Live' : 'Connecting...'}</div>
                  </div>
                </Link>
              )}
              <Link to={`/projects/${activeWorkspace.projectId}`} className="ds-icon-btn" title="Project overview">
                <Icon name="feed" size={15} />
              </Link>
            </footer>
          </aside>
        )}
      </div>

      {/* Panel 3: Main Chat Area */}
      <main className="ds-chat">
        {activeWorkspace && activeChannel ? (
          <>
            <header className="ds-chat-head">
              <div className="ds-chat-title-wrap">
                <button type="button" className="ds-icon-btn ds-mobile-only" aria-label="Open channels" onClick={() => setMobileNavOpen(true)}>
                  <Icon name="feed" size={16} />
                </button>
                <Icon name="hash" size={20} />
                <strong className="ds-chat-ch-name">{activeChannel.name}</strong>
                {activeChannel.description && (
                  <>
                    <span className="ds-head-sep" />
                    <span className="ds-chat-desc" title={activeChannel.description}>{activeChannel.description}</span>
                  </>
                )}
              </div>

              <div className="ds-chat-tools">
                <div className="ds-search-box">
                  <Icon name="search" size={14} />
                  <input
                    className="ds-search-input"
                    placeholder={`Search #${activeChannel.name}`}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    aria-label="Search messages"
                  />
                  {searchQuery && (
                    <button type="button" className="ds-mini-btn" onClick={() => setSearchQuery('')} aria-label="Clear search">
                      <Icon name="x" size={12} />
                    </button>
                  )}
                </div>

                {/* Notification Settings Menu */}
                <div className="ds-popover-wrap">
                  <button
                    type="button"
                    className="ds-icon-btn"
                    title="Notification settings"
                    aria-label="Notification settings"
                    onClick={() => { setShowNotifyMenu((v) => !v); setShowChannelOptions(false); }}
                  >
                    <Icon name="bell" size={16} />
                  </button>
                  {showNotifyMenu && (
                    <div className="ds-popover">
                      <strong className="small">Channel notifications</strong>
                      {(['all', 'mentions', 'muted'] as NotifyMode[]).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          className={`ds-pop-item${(notifyPrefs[activeChannel.id] ?? 'all') === mode ? ' active' : ''}`}
                          onClick={() => setChannelNotify(activeChannel.id, mode)}
                        >
                          <span>{mode === 'all' ? 'All messages' : mode === 'mentions' ? 'Only @mentions' : 'Mute channel'}</span>
                          {(notifyPrefs[activeChannel.id] ?? 'all') === mode && <Icon name="check" size={14} />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Channel Options Menu */}
                <div className="ds-popover-wrap">
                  <button
                    type="button"
                    className="ds-icon-btn"
                    title="Channel options"
                    aria-label="Channel options"
                    onClick={() => { setShowChannelOptions((v) => !v); setShowNotifyMenu(false); }}
                  >
                    <Icon name="settings" size={16} />
                  </button>
                  {showChannelOptions && (
                    <div className="ds-popover">
                      <strong className="small">#{activeChannel.name}</strong>
                      <p className="ds-pop-note">{activeChannel.description || 'Team collaboration channel'}</p>
                      <Link className="ds-pop-item" to={`/projects/${activeWorkspace.projectId}`} onClick={() => setShowChannelOptions(false)}>
                        Open project page
                      </Link>
                      {activeWorkspace.isLeader && (
                        <>
                          <button
                            type="button"
                            className="ds-pop-item"
                            onClick={() => {
                              setEditingChannel(activeChannel);
                              setEditChannelName(activeChannel.name);
                              setEditChannelDesc(activeChannel.description);
                              setShowChannelOptions(false);
                            }}
                          >
                            Edit channel
                          </button>
                          {activeChannel.name !== 'general' && (
                            <button type="button" className="ds-pop-item danger" onClick={() => removeChannel(activeChannel.id)}>
                              Delete channel
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  className={`ds-icon-btn${showMembers ? ' active' : ''}`}
                  title="Toggle member list"
                  aria-label="Toggle member list"
                  onClick={() => {
                    if (window.innerWidth <= 1120) setMobileMembersOpen((v) => !v);
                    else setShowMembers((v) => !v);
                  }}
                >
                  <Icon name="team" size={16} />
                </button>
              </div>
            </header>

            {error && <div style={{ padding: '8px 16px' }}><ErrorNote message={error} /></div>}

            <div className="ds-messages">
              {messagesLoading ? (
                <div className="ds-center" style={{ padding: 32 }}><Spinner label="Loading messages" /></div>
              ) : messages.length === 0 ? (
                <div className="ds-ch-welcome">
                  <div className="ds-ch-welcome-icon"><Icon name="hash" size={28} /></div>
                  <h2>{debouncedSearch ? `No matches for "${debouncedSearch}"` : `Welcome to #${activeChannel.name}!`}</h2>
                  <p>
                    {debouncedSearch
                      ? 'Try another search term or clear the search filter.'
                      : activeChannel.name === 'announcements' && !activeWorkspace.isLeader
                        ? 'This is where your team leader shares important updates and milestones.'
                        : `This is the start of the #${activeChannel.name} channel in ${activeWorkspace.name}.`}
                  </p>
                </div>
              ) : (
                messages.map((m, index) => {
                  const prev = index > 0 ? messages[index - 1] : null;
                  const grouped = Boolean(
                    prev
                    && prev.senderId === m.senderId
                    && !m.replyTo
                    && !prev.deletedAt
                    && new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < 5 * 60 * 1000,
                  );
                  const isMine = m.senderId === user?.id;
                  const isDeleted = Boolean(m.deletedAt);
                  const senderMember = activeWorkspace.members.find((mem) => mem.userId === m.senderId);
                  const reactionEntries = Object.entries(m.reactions ?? {}).filter(([, ids]) => ids.length > 0);

                  return (
                    <article key={m.id} className={`ds-msg${grouped ? ' grouped' : ''}`}>
                      {grouped ? (
                        <span className="ds-msg-gutter-time">{formatTime(m.createdAt)}</span>
                      ) : (
                        <button
                          type="button"
                          className="ds-msg-av"
                          onClick={() => senderMember && openMemberProfile(senderMember)}
                          title={`View ${m.senderName}'s profile`}
                        >
                          <Avatar name={m.senderName} size={38} />
                        </button>
                      )}

                      <div className="ds-msg-content">
                        {!grouped && (
                          <div className="ds-msg-meta">
                            <button
                              type="button"
                              className={`ds-msg-author${m.senderRole === 'Owner' ? ' leader' : ''}`}
                              onClick={() => senderMember && openMemberProfile(senderMember)}
                            >
                              {m.senderName}
                            </button>
                            <span className={`ds-role-pill${m.senderRole === 'Owner' ? ' leader' : ''}`}>
                              {m.senderRole === 'Owner' ? 'Leader' : m.senderRole}
                            </span>
                            <span className="ds-msg-time" title={new Date(m.createdAt).toLocaleString()}>
                              {formatTime(m.createdAt)} · {timeAgo(m.createdAt)}
                            </span>
                            {m.editedAt && !isDeleted && <span className="ds-edited">(edited)</span>}
                          </div>
                        )}

                        {m.replyTo && !isDeleted && (
                          <div className="ds-reply-ref">
                            <Icon name="reply" size={12} />
                            <strong>@{m.replyTo.senderName}</strong>
                            <span>{m.replyTo.deletedAt ? 'Message deleted' : m.replyTo.body.slice(0, 120)}</span>
                          </div>
                        )}

                        {isDeleted ? (
                          <p className="ds-deleted-msg">Message deleted</p>
                        ) : editingId === m.id ? (
                          <div className="ds-edit-box">
                            <textarea className="ds-input" rows={2} value={editBody} onChange={(e) => setEditBody(e.target.value)} maxLength={2000} />
                            <div className="row" style={{ marginTop: 6 }}>
                              <button type="button" className="btn btn-small btn-primary" onClick={() => saveEdit(m.id)}>Save</button>
                              <button type="button" className="btn btn-small" onClick={() => setEditingId(null)}>Cancel</button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <MessageBody body={m.body} members={activeWorkspace.members} />
                            {grouped && m.editedAt && <span className="ds-edited">(edited)</span>}
                            {m.attachments?.length > 0 && (
                              <div className="ds-att-list">
                                {m.attachments.map((att, idx) => {
                                  if (att.type === 'link') {
                                    return (
                                      <a key={idx} className="ds-att-card" href={att.url} target="_blank" rel="noopener noreferrer">
                                        <Icon name="link" size={15} />
                                        <div>
                                          <strong>{att.title}</strong>
                                          <div className="ds-att-sub">{att.url}</div>
                                        </div>
                                      </a>
                                    );
                                  }
                                  if (att.type === 'file') {
                                    return (
                                      <div key={idx} className="ds-att-file">
                                        <div className="spread">
                                          <div className="row" style={{ gap: 6 }}>
                                            <Icon name="file" size={15} />
                                            <strong>{att.filename}</strong>
                                          </div>
                                          <span className="ds-att-sub">{formatBytes(att.size)}</span>
                                        </div>
                                        {att.preview && <pre className="ds-file-preview"><code>{att.preview.slice(0, 600)}</code></pre>}
                                      </div>
                                    );
                                  }
                                  return <CodeBlock key={idx} code={att.code} lang={`${att.title} (${att.language})`} />;
                                })}
                              </div>
                            )}

                            {reactionEntries.length > 0 && (
                              <div className="ds-reactions">
                                {reactionEntries.map(([emoji, ids]) => {
                                  const mine = user ? ids.includes(user.id) : false;
                                  return (
                                    <button
                                      key={emoji}
                                      type="button"
                                      className={`ds-react-pill${mine ? ' mine' : ''}`}
                                      onClick={() => toggleReaction(m.id, emoji)}
                                    >
                                      <span>{emoji}</span>
                                      <span>{ids.length}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </>
                        )}
                      </div>

                      {!isDeleted && editingId !== m.id && (
                        <div className="ds-msg-toolbar">
                          <div className="ds-popover-wrap">
                            <button
                              type="button"
                              className="ds-tool-btn"
                              title="Add reaction"
                              aria-label="Add reaction"
                              onClick={() => setReactingMessageId(reactingMessageId === m.id ? null : m.id)}
                            >
                              <Icon name="smile" size={14} />
                            </button>
                            {reactingMessageId === m.id && (
                              <div className="ds-react-bar">
                                {QUICK_EMOJIS.map((em) => (
                                  <button key={em} type="button" onClick={() => toggleReaction(m.id, em)}>{em}</button>
                                ))}
                              </div>
                            )}
                          </div>
                          {canPostHere && (
                            <button type="button" className="ds-tool-btn" title="Reply" aria-label="Reply" onClick={() => setReplyTo(m)}>
                              <Icon name="reply" size={14} />
                            </button>
                          )}
                          {isMine && canPostHere && (
                            <button type="button" className="ds-tool-btn" title="Edit" aria-label="Edit" onClick={() => { setEditingId(m.id); setEditBody(m.body); }}>
                              <Icon name="edit" size={14} />
                            </button>
                          )}
                          {(isMine || activeWorkspace.isLeader) && (
                            <button type="button" className="ds-tool-btn danger" title="Delete" aria-label="Delete" onClick={() => deleteMessage(m.id)}>
                              <Icon name="trash" size={14} />
                            </button>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {typingNames.length > 0 && (
              <div className="ds-typing">
                <span className="ds-typing-dots"><i /><i /><i /></span>
                <span>{typingNames.join(', ')} {typingNames.length === 1 ? 'is' : 'are'} typing...</span>
              </div>
            )}

            <div className="ds-composer-wrap">
              {!canPostHere ? (
                <div className="ds-readonly-banner">Only the team leader can post announcements in #announcements.</div>
              ) : (
                <form className="ds-composer-box" onSubmit={sendMessage}>
                  {replyTo && (
                    <div className="ds-reply-banner">
                      <span>Replying to <strong>{replyTo.senderName}</strong>: {replyTo.body.slice(0, 70)}</span>
                      <button type="button" className="ds-mini-btn" onClick={() => setReplyTo(null)}><Icon name="x" size={12} /></button>
                    </div>
                  )}

                  {showMentionPicker && (
                    <div className="ds-picker-tray">
                      <span className="small muted">Mention teammate:</span>
                      {activeWorkspace.members.map((mem) => (
                        <button key={mem.userId} type="button" className="ds-pick-chip" onClick={() => insertMention(mem)}>
                          @{mem.name}
                        </button>
                      ))}
                    </div>
                  )}

                  {showEmojiPicker && (
                    <div className="ds-picker-tray">
                      {COMPOSER_EMOJIS.map((em) => (
                        <button
                          key={em}
                          type="button"
                          className="ds-emoji-pick"
                          onClick={() => { setDraft((d) => `${d}${em}`); setShowEmojiPicker(false); }}
                        >
                          {em}
                        </button>
                      ))}
                    </div>
                  )}

                  {attachMode === 'menu' && (
                    <div className="ds-picker-tray">
                      <button type="button" className="ds-pick-chip" onClick={() => setAttachMode('link')}><Icon name="link" size={13} /> Share Link</button>
                      <button type="button" className="ds-pick-chip" onClick={() => setAttachMode('snippet')}><Icon name="code" size={13} /> Code Snippet</button>
                      <button type="button" className="ds-pick-chip" onClick={() => fileInputRef.current?.click()}><Icon name="file" size={13} /> Attach File</button>
                    </div>
                  )}

                  {(attachMode === 'link' || attachMode === 'snippet' || attachMode === 'file') && (
                    <div className="ds-attach-form">
                      <div className="spread">
                        <strong className="small">
                          {attachMode === 'link' ? 'Link attachment' : attachMode === 'snippet' ? 'Code snippet' : `File: ${fileAttachment?.filename}`}
                        </strong>
                        <button type="button" className="ds-mini-btn" onClick={() => { setAttachMode('none'); setFileAttachment(null); }}>
                          <Icon name="x" size={12} /> Remove
                        </button>
                      </div>
                      {attachMode === 'link' && (
                        <div className="row" style={{ gap: 8 }}>
                          <input className="ds-input" placeholder="Title" value={attachTitle} onChange={(e) => setAttachTitle(e.target.value)} maxLength={100} />
                          <input className="ds-input" type="url" placeholder="https://..." value={attachUrl} onChange={(e) => setAttachUrl(e.target.value)} />
                        </div>
                      )}
                      {attachMode === 'snippet' && (
                        <>
                          <div className="row" style={{ gap: 8 }}>
                            <input className="ds-input" placeholder="Snippet title" value={attachTitle} onChange={(e) => setAttachTitle(e.target.value)} maxLength={100} />
                            <input className="ds-input" style={{ width: 120 }} placeholder="Lang (ts)" value={attachLang} onChange={(e) => setAttachLang(e.target.value)} maxLength={30} />
                          </div>
                          <textarea className="ds-input" rows={3} placeholder="Paste code..." value={attachCode} onChange={(e) => setAttachCode(e.target.value)} maxLength={4000} />
                        </>
                      )}
                    </div>
                  )}

                  <input ref={fileInputRef} type="file" hidden onChange={handleFilePicked} />

                  <div className="ds-composer-row">
                    <button
                      type="button"
                      className="ds-comp-btn"
                      title="Attach link, code, or file"
                      aria-label="Attach"
                      onClick={() => setAttachMode((m) => (m === 'none' ? 'menu' : 'none'))}
                    >
                      <Icon name="paperclip" size={18} />
                    </button>
                    <textarea
                      className="ds-composer-input"
                      rows={1}
                      value={draft}
                      onChange={(e) => handleDraftChange(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          sendMessage(e);
                        }
                      }}
                      placeholder={`Message #${activeChannel.name} (@ to mention, Shift+Enter for newline)`}
                      maxLength={2000}
                    />
                    <button
                      type="button"
                      className="ds-comp-btn"
                      title="Mention teammate"
                      aria-label="Mention"
                      onClick={() => setShowMentionPicker((v) => !v)}
                    >
                      <strong style={{ fontSize: 15 }}>@</strong>
                    </button>
                    <button
                      type="button"
                      className="ds-comp-btn"
                      title="Insert emoji"
                      aria-label="Emoji"
                      onClick={() => setShowEmojiPicker((v) => !v)}
                    >
                      <Icon name="smile" size={18} />
                    </button>
                    <button type="submit" className="ds-send-btn" disabled={sending || !draft.trim()} aria-label="Send message">
                      <Icon name="send" size={16} />
                    </button>
                  </div>
                </form>
              )}
            </div>
          </>
        ) : (
          <div className="ds-center"><Spinner label="Loading workspace" /></div>
        )}
      </main>

      {/* Panel 4: Team Members Sidebar */}
      {activeWorkspace && (showMembers || mobileMembersOpen) && (
        <aside className={`ds-members${mobileMembersOpen ? ' open' : ''}`} aria-label="Team members">
          <div className="ds-members-scroll">
            {leaderMember && (
              <div className="ds-mem-group">
                <div className="ds-mem-label">TEAM LEADER — 1</div>
                {renderMemberItem(leaderMember)}
              </div>
            )}

            <div className="ds-mem-group">
              <div className="ds-mem-label">ONLINE — {onlineNonLeaders.length}</div>
              {onlineNonLeaders.length === 0 ? (
                <div className="ds-ch-empty">No other members online</div>
              ) : onlineNonLeaders.map(renderMemberItem)}
            </div>

            {offlineNonLeaders.length > 0 && (
              <div className="ds-mem-group">
                <div className="ds-mem-label">OFFLINE — {offlineNonLeaders.length}</div>
                {offlineNonLeaders.map(renderMemberItem)}
              </div>
            )}
          </div>

          {!activeWorkspace.isLeader && (
            <div className="ds-members-foot">
              <button type="button" className="btn btn-small btn-danger btn-block" onClick={leaveWorkspace}>
                Leave team
              </button>
            </div>
          )}
        </aside>
      )}

      {/* Join Team by Code Modal */}
      {showJoinModal && (
        <div className="ds-modal-backdrop" onClick={() => setShowJoinModal(false)}>
          <form className="ds-modal" onSubmit={joinByTeamCode} onClick={(e) => e.stopPropagation()}>
            <div className="spread">
              <h2>Join a team</h2>
              <button type="button" className="ds-icon-btn" onClick={() => setShowJoinModal(false)}><Icon name="x" size={16} /></button>
            </div>
            <p className="muted small">Enter an 8-character team code to unlock its workspace.</p>
            <input className="ds-input" placeholder="e.g. ABCD2345" value={joinCode} onChange={(e) => setJoinCode(e.target.value.toUpperCase())} maxLength={12} required />
            {joinError && <ErrorNote message={joinError} />}
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-small" onClick={() => setShowJoinModal(false)}>Cancel</button>
              <button className="btn btn-small btn-primary" disabled={joinBusy}>{joinBusy ? 'Joining...' : 'Join Workspace'}</button>
            </div>
          </form>
        </div>
      )}

      {/* Member SquadUp Profile Modal */}
      {selectedMember && (
        <div className="ds-modal-backdrop" onClick={() => setSelectedMember(null)}>
          <div className="ds-modal" onClick={(e) => e.stopPropagation()}>
            <div className="spread">
              <div className="row">
                <Avatar name={selectedMember.name} size={48} />
                <div>
                  <h2 style={{ margin: 0 }}>{selectedMember.name}</h2>
                  <div className="small muted">{selectedMember.headline || selectedMember.role}</div>
                </div>
              </div>
              <button type="button" className="ds-icon-btn" onClick={() => setSelectedMember(null)}><Icon name="x" size={16} /></button>
            </div>

            <div className="row-wrap">
              <Chip tone={selectedMember.isLeader ? 'accent' : 'default'}>
                {selectedMember.isLeader ? 'Team Leader' : selectedMember.role}
              </Chip>
              <Chip tone={onlineSet.has(selectedMember.userId) ? 'good' : 'muted'}>
                {onlineSet.has(selectedMember.userId) ? 'Online' : 'Offline'}
              </Chip>
            </div>

            <SocialLinks githubUrl={memberProfile?.githubUrl ?? selectedMember.githubUrl} linkedinUrl={memberProfile?.linkedinUrl ?? selectedMember.linkedinUrl} />

            {memberProfileLoading ? (
              <Spinner label="Loading profile" />
            ) : memberProfile ? (
              <div className="stack">
                {memberProfile.bio && <p className="small">{memberProfile.bio}</p>}
                <div>
                  <strong className="small">Skills</strong>
                  <div className="row-wrap" style={{ marginTop: 6 }}>
                    {memberProfile.skills.length === 0
                      ? <span className="muted small">No skills listed</span>
                      : memberProfile.skills.map((s) => <Chip key={s.name}>{s.name}</Chip>)}
                  </div>
                </div>
                {memberProfile.availability.length > 0 && (
                  <div>
                    <strong className="small">Availability</strong>
                    <div className="row-wrap" style={{ marginTop: 6 }}>
                      {memberProfile.availability.slice(0, 6).map((a, i) => (
                        <Chip key={i} tone="good">{DAYS[a.day]} {SLOTS[a.slot]}</Chip>
                      ))}
                      {memberProfile.availability.length > 6 && (
                        <span className="muted small">+{memberProfile.availability.length - 6} more</span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
