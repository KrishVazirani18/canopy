// Every `lucide-react` import in the renderer resolves to this file (see paperIcons in vite.config.ts). It passes
// lucide through, except that each icon redrawn for Paper (paper-icons.ts) draws its Paper version while the window
// is in Paper and lucide's own in every other theme. A new Paper icon goes in paper-icons.ts and both lists here.
import { createElement, forwardRef, useSyncExternalStore } from 'react';
import * as lucide from 'lucide-react';
import type { LucideIcon, LucideProps } from 'lucide-react';
import { paperIcons } from './paper-icons';

export * from 'lucide-react';

type Name = keyof typeof paperIcons;

/** Lucide's own drawing of each icon Paper redraws (the Playground shows them side by side). */
export const stockIcons = {
  AlertTriangleIcon: lucide.AlertTriangleIcon, AppWindowIcon: lucide.AppWindowIcon, ArchiveIcon: lucide.ArchiveIcon,
  ArchiveRestoreIcon: lucide.ArchiveRestoreIcon, ArrowDownIcon: lucide.ArrowDownIcon,
  ArrowDownToLineIcon: lucide.ArrowDownToLineIcon, ArrowDownUpIcon: lucide.ArrowDownUpIcon,
  ArrowRightIcon: lucide.ArrowRightIcon, ArrowRightLeftIcon: lucide.ArrowRightLeftIcon,
  ArrowUpIcon: lucide.ArrowUpIcon, ArrowUpRightIcon: lucide.ArrowUpRightIcon, BarChart3Icon: lucide.BarChart3Icon,
  BookOpenIcon: lucide.BookOpenIcon, BookmarkIcon: lucide.BookmarkIcon, BotIcon: lucide.BotIcon,
  CheckCircle2Icon: lucide.CheckCircle2Icon, CheckIcon: lucide.CheckIcon, ChevronDownIcon: lucide.ChevronDownIcon,
  ChevronLeftIcon: lucide.ChevronLeftIcon, ChevronRightIcon: lucide.ChevronRightIcon,
  ChevronUpIcon: lucide.ChevronUpIcon, CircleAlertIcon: lucide.CircleAlertIcon,
  CircleCheckIcon: lucide.CircleCheckIcon, CircleUserRoundIcon: lucide.CircleUserRoundIcon,
  ClockIcon: lucide.ClockIcon, Code2Icon: lucide.Code2Icon, CopyIcon: lucide.CopyIcon,
  CornerDownRightIcon: lucide.CornerDownRightIcon, DownloadIcon: lucide.DownloadIcon,
  ExternalLinkIcon: lucide.ExternalLinkIcon, EyeOffIcon: lucide.EyeOffIcon, FileArchiveIcon: lucide.FileArchiveIcon,
  FileAudioIcon: lucide.FileAudioIcon, FileCodeIcon: lucide.FileCodeIcon, FileDiffIcon: lucide.FileDiffIcon,
  FileIcon: lucide.FileIcon, FileImageIcon: lucide.FileImageIcon, FileSpreadsheetIcon: lucide.FileSpreadsheetIcon,
  FileTextIcon: lucide.FileTextIcon, FileVideoIcon: lucide.FileVideoIcon, FolderIcon: lucide.FolderIcon,
  FolderOpenIcon: lucide.FolderOpenIcon, FolderPlusIcon: lucide.FolderPlusIcon, GaugeIcon: lucide.GaugeIcon,
  GitBranchIcon: lucide.GitBranchIcon, GitForkIcon: lucide.GitForkIcon,
  GitPullRequestIcon: lucide.GitPullRequestIcon, GripVerticalIcon: lucide.GripVerticalIcon,
  HistoryIcon: lucide.HistoryIcon, HouseIcon: lucide.HouseIcon, InfoIcon: lucide.InfoIcon,
  KeyRoundIcon: lucide.KeyRoundIcon, KeyboardIcon: lucide.KeyboardIcon, LayersIcon: lucide.LayersIcon,
  LayoutGridIcon: lucide.LayoutGridIcon, ListOrderedIcon: lucide.ListOrderedIcon, Loader2Icon: lucide.Loader2Icon,
  LockIcon: lucide.LockIcon, LogInIcon: lucide.LogInIcon, MapIcon: lucide.MapIcon,
  Maximize2Icon: lucide.Maximize2Icon, MessageCircleIcon: lucide.MessageCircleIcon,
  MessageCircleQuestionIcon: lucide.MessageCircleQuestionIcon, MessageSquareIcon: lucide.MessageSquareIcon,
  Minimize2Icon: lucide.Minimize2Icon, MoreHorizontalIcon: lucide.MoreHorizontalIcon,
  MousePointer2Icon: lucide.MousePointer2Icon, MousePointerClickIcon: lucide.MousePointerClickIcon,
  OctagonXIcon: lucide.OctagonXIcon, PaletteIcon: lucide.PaletteIcon, PanelLeftIcon: lucide.PanelLeftIcon,
  PanelRightIcon: lucide.PanelRightIcon, PencilIcon: lucide.PencilIcon,
  PersonStandingIcon: lucide.PersonStandingIcon, PinIcon: lucide.PinIcon, PinOffIcon: lucide.PinOffIcon,
  PlayIcon: lucide.PlayIcon, PlugIcon: lucide.PlugIcon, PlusIcon: lucide.PlusIcon,
  PresentationIcon: lucide.PresentationIcon, RefreshCwIcon: lucide.RefreshCwIcon,
  RotateCcwIcon: lucide.RotateCcwIcon, RotateCwIcon: lucide.RotateCwIcon, SearchIcon: lucide.SearchIcon,
  SettingsIcon: lucide.SettingsIcon, ShieldAlertIcon: lucide.ShieldAlertIcon,
  ShieldCheckIcon: lucide.ShieldCheckIcon, SlidersHorizontalIcon: lucide.SlidersHorizontalIcon,
  SquareIcon: lucide.SquareIcon, SquarePenIcon: lucide.SquarePenIcon, SquareTerminalIcon: lucide.SquareTerminalIcon,
  StoreIcon: lucide.StoreIcon, TextQuoteIcon: lucide.TextQuoteIcon, Trash2Icon: lucide.Trash2Icon,
  TriangleAlertIcon: lucide.TriangleAlertIcon, WorkflowIcon: lucide.WorkflowIcon, WrenchIcon: lucide.WrenchIcon,
  XIcon: lucide.XIcon,
} satisfies Record<Name, LucideIcon>;

const subscribe = (notify: () => void) => {
  window.addEventListener('canopy:theme', notify);
  return () => window.removeEventListener('canopy:theme', notify);
};
const isPaper = () => !!document.documentElement.dataset.paper;

function themed(name: Name): LucideIcon {
  const Icon = forwardRef<SVGSVGElement, LucideProps>((props, ref) =>
    createElement(useSyncExternalStore(subscribe, isPaper) ? paperIcons[name] : stockIcons[name], { ...props, ref }));
  Icon.displayName = name;
  return Icon;
}

export const {
  AlertTriangleIcon, AppWindowIcon, ArchiveIcon, ArchiveRestoreIcon, ArrowDownIcon, ArrowDownToLineIcon,
  ArrowDownUpIcon, ArrowRightIcon, ArrowRightLeftIcon, ArrowUpIcon, ArrowUpRightIcon, BarChart3Icon, BookOpenIcon,
  BookmarkIcon, BotIcon, CheckCircle2Icon, CheckIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon,
  ChevronUpIcon, CircleAlertIcon, CircleCheckIcon, CircleUserRoundIcon, ClockIcon, Code2Icon, CopyIcon,
  CornerDownRightIcon, DownloadIcon, ExternalLinkIcon, EyeOffIcon, FileArchiveIcon, FileAudioIcon, FileCodeIcon,
  FileDiffIcon, FileIcon, FileImageIcon, FileSpreadsheetIcon, FileTextIcon, FileVideoIcon, FolderIcon,
  FolderOpenIcon, FolderPlusIcon, GaugeIcon, GitBranchIcon, GitForkIcon, GitPullRequestIcon, GripVerticalIcon,
  HistoryIcon, HouseIcon, InfoIcon, KeyRoundIcon, KeyboardIcon, LayersIcon, LayoutGridIcon, ListOrderedIcon,
  Loader2Icon, LockIcon, LogInIcon, MapIcon, Maximize2Icon, MessageCircleIcon, MessageCircleQuestionIcon,
  MessageSquareIcon, Minimize2Icon, MoreHorizontalIcon, MousePointer2Icon, MousePointerClickIcon, OctagonXIcon,
  PaletteIcon, PanelLeftIcon, PanelRightIcon, PencilIcon, PersonStandingIcon, PinIcon, PinOffIcon, PlayIcon,
  PlugIcon, PlusIcon, PresentationIcon, RefreshCwIcon, RotateCcwIcon, RotateCwIcon, SearchIcon, SettingsIcon,
  ShieldAlertIcon, ShieldCheckIcon, SlidersHorizontalIcon, SquareIcon, SquarePenIcon, SquareTerminalIcon, StoreIcon,
  TextQuoteIcon, Trash2Icon, TriangleAlertIcon, WorkflowIcon, WrenchIcon, XIcon,
} = Object.fromEntries((Object.keys(stockIcons) as Name[]).map(name => [name, themed(name)])) as Record<Name, LucideIcon>;
