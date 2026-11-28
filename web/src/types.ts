export interface Skill { name: string; category: string; level: number }
export interface Slot { day: number; slot: number }

export interface Profile {
  id: string;
  name: string;
  email?: string;
  headline: string;
  bio: string;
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
export interface Member { userId: string; name: string; headline: string; role: string; status: MemberStatus }

export interface ProjectDetail extends ProjectSummary {
  isOwner: boolean;
  myStatus: MemberStatus | null;
  joinCode: string | null;
  members: Member[];
}

export interface TeamSummary {
  teamId: string;
  projectId: string;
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
  user: { id: string; name: string; headline: string; experienceLevel: number; skills: string[] };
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
