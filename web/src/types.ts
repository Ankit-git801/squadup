export interface Skill { name: string; category: string; level: number }
export interface Slot { day: number; slot: number }

export interface Profile {
  id: string;
  name: string;
  email?: string;
  headline: string;
  bio: string;
  githubUrl?: string;
  linkedinUrl?: string;
  interests: string[];
  experienceLevel: number;
  skills: Skill[];
  availability: Slot[];
}

export interface ProjectRole { id: string; role: string; skills: string[]; filled: boolean }

export interface ProjectSummary {
  id: string;
  title: string;
  domain: string;
  description: string;
  status: 'open' | 'full' | 'closed';
  teamSize: number;
  createdAt: string;
  owner: { id: string; name: string };
  teamId: string;
  roles: ProjectRole[];
  memberCount: number;
}

export type MemberStatus = 'active' | 'invited' | 'requested' | 'declined';
export interface Member { userId: string; name: string; headline: string; githubUrl?: string; linkedinUrl?: string; role: string; status: MemberStatus }

export interface ProjectDetail extends ProjectSummary {
  isOwner: boolean;
  myStatus: MemberStatus | null;
  workspaceId?: string | null;
  joinCode: string | null;
  members: Member[];
}

export interface TeamSummary {
  teamId: string;
  projectId: string;
  workspaceId?: string | null;
  title: string;
  domain: string;
  projectStatus: string;
  teamSize: number;
  role: string;
  status: MemberStatus;
  isOwner: boolean;
  memberCount: number;
  pendingRequests: number;
}

export interface Paged<T> { items: T[]; page: number; hasMore: boolean }

export interface Weights { skill: number; availability: number; interest: number; experience: number }

export interface Match {
  user: { id: string; name: string; headline: string; experienceLevel: number; skills: string[]; githubUrl?: string; linkedinUrl?: string };
  score: number;
  breakdown: Weights;
  matchedSkills: string[];
  sharedSlots: number;
  reasons: string[];
  draft: string;
}

export interface TraceStep { tool: string; label: string; detail: string; mode: 'code' | 'llm' | 'fallback'; ms: number }

export interface ProposalResult {
  requirement: { domain: string; roles: { role: string; skills: string[] }[] };
  weights: Weights;
  roles: { role: string; skills: string[]; pick: Match | null; alternates: Match[] }[];
  roleSplit: { userId: string; name: string; role: string; responsibilities: string[] }[];
  nextSteps: string[];
  trace: TraceStep[];
  llmUsed: boolean;
}

export interface Proposal {
  id: string;
  goal: string;
  projectId: string | null;
  status: 'pending' | 'approved' | 'rejected';
  result: ProposalResult;
  createdAt: string;
}

export interface Notification {
  id: string;
  type: string;
  title: string;
  body: string;
  data: { projectId?: string; teamId?: string };
  read: boolean;
  createdAt: string;
}

export interface Message {
  id: string;
  body: string;
  aiDrafted: boolean;
  createdAt: string;
  otherUser: { id: string; name: string; headline: string };
}

export interface Dashboard {
  counts: { students: number; openProjects: number; myTeams: number; pendingInvites: number; requestsToReview: number };
  skillMarket: { name: string; demand: number; supply: number }[];
  teamGaps: { projectId: string; title: string; role: string; skills: string[] }[];
}

export interface WorkspaceChannel {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  isDefault: boolean;
  createdAt: string;
  unreadCount: number;
}

export interface WorkspaceSummary {
  id: string;
  teamId: string;
  projectId: string;
  name: string;
  description: string;
  projectTitle: string;
  domain: string;
  projectStatus: string;
  role: string;
  isLeader: boolean;
  memberCount: number;
  unreadCount: number;
  channels: WorkspaceChannel[];
}

export interface WorkspaceMember {
  userId: string;
  name: string;
  headline: string;
  bio?: string;
  experienceLevel?: number;
  skills?: string[];
  githubUrl?: string;
  linkedinUrl?: string;
  role: string;
  isLeader: boolean;
  joinedAt: string;
}

export type WorkspaceAttachment =
  | { type: 'link'; title: string; url: string }
  | { type: 'snippet'; title: string; language: string; code: string }
  | { type: 'file'; filename: string; mimeType: string; size: number; preview: string };

export interface ChannelMessage {
  id: string;
  channelId: string;
  senderId: string;
  senderName: string;
  senderHeadline: string;
  senderRole: string;
  replyToId: string | null;
  replyTo: { id: string; senderName: string; body: string; deletedAt: string | null } | null;
  body: string;
  mentions: string[];
  attachments: WorkspaceAttachment[];
  reactions?: Record<string, string[]>;
  editedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
}

export interface WorkspaceDetail {
  id: string;
  teamId: string;
  projectId: string;
  name: string;
  description: string;
  projectTitle: string;
  domain: string;
  isLeader: boolean;
  role: string;
  channels: WorkspaceChannel[];
  members: WorkspaceMember[];
  onlineUserIds: string[];
}
