import type { ReactNode } from "react";
import {
  ArrowRight,
  Book,
  Check,
  ChevronDown,
  ChevronLeft,
  Clock,
  ExternalLink,
  FilePlus,
  FileText,
  Flag,
  Folder,
  FolderPlus,
  HelpCircle,
  Image as LucideImage,
  Inbox,
  KeyRound,
  Link2,
  Maximize2,
  Menu,
  MessageSquare,
  MoreHorizontal,
  PanelLeft,
  PanelRight,
  Pause,
  Pencil,
  Pin,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shield,
  ShoppingBasket,
  X,
} from "lucide-react";

const STROKE = 1.75;

/* Shared icon wrapper (kept for any custom inline glyphs). */
export function Ic({ children, size = 16 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      className="ic"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={STROKE}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

/* Unified lucide-react icon exports (matching overlays, files, and shadcn UI). */
export const IconBook = <Book className="ic" size={16} strokeWidth={STROKE} aria-hidden="true" />;
export const IconSearch = <Search className="ic" size={16} strokeWidth={STROKE} aria-hidden="true" />;
export const IconSync = <RefreshCw className="ic" size={19} strokeWidth={STROKE} aria-hidden="true" />;
export const IconCheck = <Check className="ic" size={16} strokeWidth={STROKE} aria-hidden="true" />;
export const IconHelp = <HelpCircle className="ic" size={16} strokeWidth={STROKE} aria-hidden="true" />;
export const IconRefresh = <RefreshCw className="ic" size={16} strokeWidth={STROKE} aria-hidden="true" />;
export const IconFlag = <Flag className="ic" size={16} strokeWidth={STROKE} aria-hidden="true" />;
export const IconFile = <FileText className="ic" size={16} strokeWidth={STROKE} aria-hidden="true" />;
export const IconChev = <ChevronDown className="ic chev" size={18} strokeWidth={STROKE} aria-hidden="true" />;
export const IconExt = <ExternalLink className="ic" size={15} strokeWidth={STROKE} aria-hidden="true" />;
export const IconArrow = <ArrowRight className="ic" size={16} strokeWidth={STROKE} aria-hidden="true" />;
export const IconX = <X className="ic" size={18} strokeWidth={STROKE} aria-hidden="true" />;
export const IconKey = <KeyRound className="ic" size={19} strokeWidth={STROKE} aria-hidden="true" />;
export const IconLink = <Link2 className="ic" size={15} strokeWidth={STROKE} aria-hidden="true" />;
export const IconInbox = <Inbox className="ic" size={16} strokeWidth={STROKE} aria-hidden="true" />;
export const IconPlus = <Plus className="ic" size={16} strokeWidth={STROKE} aria-hidden="true" />;
export const IconComment = <MessageSquare className="ic" size={15} strokeWidth={STROKE} aria-hidden="true" />;
export const IconShield = <Shield className="ic" size={15} strokeWidth={STROKE} aria-hidden="true" />;
export const IconClock = <Clock className="ic" size={15} strokeWidth={STROKE} aria-hidden="true" />;
export const IconBack = <ChevronLeft className="ic" size={20} strokeWidth={STROKE} aria-hidden="true" />;
export const IconGear = <Settings className="ic" size={20} strokeWidth={STROKE} aria-hidden="true" />;
export const IconEdit = <Pencil className="ic" size={16} strokeWidth={STROKE} aria-hidden="true" />;
export const IconPause = <Pause className="ic" size={16} strokeWidth={STROKE} aria-hidden="true" />;
export const IconPlay = <Play className="ic" size={16} strokeWidth={STROKE} aria-hidden="true" />;
export const IconFolder = <Folder className="ic" size={16} strokeWidth={STROKE} aria-hidden="true" />;
export const IconFolderPlus = <FolderPlus className="ic" size={15} strokeWidth={STROKE} aria-hidden="true" />;
export const IconFilePlus = <FilePlus className="ic" size={15} strokeWidth={STROKE} aria-hidden="true" />;
export const IconImage = <LucideImage className="ic" size={16} strokeWidth={STROKE} aria-hidden="true" />;
export const IconDots = <MoreHorizontal className="ic" size={18} strokeWidth={STROKE} aria-hidden="true" />;
export const IconPin = <Pin className="ic" size={15} strokeWidth={STROKE} aria-hidden="true" />;
export const IconPanelLeft = <PanelLeft className="ic" size={16} strokeWidth={STROKE} aria-hidden="true" />;
export const IconPanelRight = <PanelRight className="ic" size={16} strokeWidth={STROKE} aria-hidden="true" />;
export const IconBasket = <ShoppingBasket className="ic" size={16} strokeWidth={STROKE} aria-hidden="true" />;
export const IconFocus = <Maximize2 className="ic" size={16} strokeWidth={STROKE} aria-hidden="true" />;
export const IconDrawer = <Menu className="ic" size={16} strokeWidth={STROKE} aria-hidden="true" />;
