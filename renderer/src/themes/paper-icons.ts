import { createLucideIcon, type IconNode } from 'lucide-react';

// Drawn on the same 24-unit grid as the toolbar. Spare interiors stay open at 14–16px.
// `draw` takes the inked lines, then any solid marks (a door, a stop, a cursor), then anything else.
const draw = (name: string, line: string, solid?: string, rest: IconNode = []) => createLucideIcon(name, [
  ...(line ? [['path', { d: line, key: 'line' }] as IconNode[number]] : []),
  ...(solid ? [['path', { d: solid, fill: 'currentColor', stroke: 'none', key: 'solid' }] as IconNode[number]] : []),
  ...rest,
]);
const ring = (r = 8.75): IconNode[number] => ['circle', { cx: 12, cy: 12, r, key: 'ring' }];
const sheet = 'M5 20.5V3.5h9l5 5v12ZM14 3.5v5h5';
const closedFolder = 'M2.75 19V5.25h6.5L12 8h9.25v11Z';
const panel = 'M3 4.5h18v15H3Z';
export const paperIcons = {
  HouseIcon: createLucideIcon('PaperHome', [
    ['path', { d: 'm2.5 10.5 9.5-7 9.5 7M5.25 9v11h13.5V9', key: 'house' }],
    ['path', { d: 'M10 13h4v7h-4Z', fill: 'currentColor', stroke: 'none', key: 'door' }],
  ]),
  SquarePenIcon: createLucideIcon('PaperCompose', [
    ['path', { d: 'M11.5 20H4V3.5h9.5l5 5V12m-5-8v5h5M14 17h7m-3.5-3.5v7', key: 'sheet' }],
  ]),
  SearchIcon: createLucideIcon('PaperSearch', [
    ['circle', { cx: 10.25, cy: 9.75, r: 6.5, key: 'lens' }],
    ['path', { d: 'm15.25 14.75 5.5 5.5', strokeWidth: 2.75, key: 'handle' }],
  ]),
  FolderIcon: createLucideIcon('PaperFolder', [
    ['path', { d: closedFolder, key: 'folder' }],
    ['path', { d: 'M3 9.5h6.25', key: 'tab' }],
  ]),
  FolderOpenIcon: createLucideIcon('PaperFolderOpen', [
    ['path', { d: 'M2.75 19V5.25h6.5L12 8h7v2.75M2.75 19l3.5-8.25h15.5L18.25 19Z', key: 'open' }],
  ]),
  FolderPlusIcon: createLucideIcon('PaperFolderPlus', [
    ['path', { d: closedFolder, key: 'folder' }],
    ['path', { d: 'M10 13.5h6m-3-3v6', key: 'add' }],
  ]),
  SettingsIcon: createLucideIcon('PaperSettings', [
    ['path', { d: 'M3.5 7.5h5m4 0h8m-17 9h10m4 0h3', key: 'rules' }],
    ['path', { d: 'M9 4.5h3v6H9Zm5 9h3v6h-3Z', fill: 'currentColor', stroke: 'none', key: 'stops' }],
  ]),
  PanelLeftIcon: createLucideIcon('PaperSidebar', [
    ['path', { d: panel + 'M9 5v14', key: 'window' }],
    ['path', { d: 'M4 5.5h4v13H4Z', fill: 'currentColor', opacity: 0.18, stroke: 'none', key: 'margin' }],
  ]),
  PanelRightIcon: createLucideIcon('PaperInspector', [
    ['path', { d: panel + 'M15 5v14', key: 'window' }],
    ['path', { d: 'M16 5.5h4v13h-4Z', fill: 'currentColor', opacity: 0.18, stroke: 'none', key: 'margin' }],
  ]),
  LayoutGridIcon: createLucideIcon('PaperPanes', [
    ['path', { d: 'M3.5 4.5h7v15h-7Zm10.5 0h6.5v6H14Zm0 9h6.5v6H14Z', key: 'panes' }],
  ]),
  ...others(),
};

// Everything else the app shows. Arrow shafts stop a unit short of the point so the square cap stays inside it.
function others() {
  const check = 'm4.5 12.5 4.75 4.75L19.5 7';
  const triangleAlert = draw('PaperWarning', 'M12 4 21 19.75H3ZM12 9.25v4.5', 'M11 15.5h2v2h-2Z');
  const circleCheck = draw('PaperDone', 'm8 12.25 2.75 2.75 5.25-5.5', undefined, [ring()]);
  const pointer = 'M4 4l16.5 6.5-7 2-2 7Z';
  return {
    // Sidebar and chat rows
    MessageSquareIcon: draw('PaperChat', 'M3.5 4.5h17v12H10l-4.5 3.5v-3.5h-2Z'),
    MessageCircleIcon: draw('PaperChatRound', 'M9.8 19.7A8.5 8.5 0 1 0 4.65 15.75L3.5 20.5Z'),
    ArchiveIcon: draw('PaperArchive', 'M3 4.5h18v4H3ZM4.5 8.5v11h15v-11M10 12.5h4'),
    ArchiveRestoreIcon: draw('PaperUnarchive', 'M3 4.5h18v4H3ZM4.5 8.5v11h4m7 0h4v-11M12 20.5v-7.75m-3 2.25 3-3 3 3'),
    ArrowDownUpIcon: draw('PaperSort', 'M7 4v15m-3.5-2.5L7 20l3.5-3.5M17 20V5m-3.5 2.5L17 4l3.5 3.5'),
    PinIcon: draw('PaperPin', 'M8 3.5h8M9.5 3.5v6.25L6.5 14h11l-3-4.25V3.5M12 14v6.5'),
    PinOffIcon: draw('PaperUnpin', 'M8 3.5h8M9.5 3.5v6.25L6.5 14h11l-3-4.25V3.5M12 14v6.5M3.5 3.5l17 17'),
    GitBranchIcon: draw('PaperBranch', 'M6 3.5v12.25M18 8.25v4.25H6M3.75 15.75h4.5v4.5h-4.5Zm12-12h4.5v4.5h-4.5Z'),
    GitForkIcon: draw('PaperFork', 'M3.75 3.75h4.5v4.5h-4.5Zm12 0h4.5v4.5h-4.5Zm-6 12h4.5v4.5h-4.5ZM6 8.25V12h12V8.25M12 12v3.75'),
    MoreHorizontalIcon: draw('PaperMore', '', 'M3.5 10.5h3v3h-3Zm7 0h3v3h-3Zm7 0h3v3h-3Z'),
    PencilIcon: draw('PaperPencil', 'M15.5 4 20 8.5 8.5 20H4v-4.5ZM13 6.5l4.5 4.5'),
    PlusIcon: draw('PaperPlus', 'M12 5v14M5 12h14'),
    XIcon: draw('PaperClose', 'm6.5 6.5 11 11m0-11-11 11'),
    // Title bar, palette and menus
    ArrowRightLeftIcon: draw('PaperSwitch', 'M4 7.5h14.5m-2-3.5L20 7.5 16.5 11M20 16.5H5.5m2-3.5L4 16.5 7.5 20'),
    BarChart3Icon: draw('PaperStats', 'M3.5 3.5v17h17M8 17v-3.5m4.5 3.5V6.5M17 17v-7'),
    SquareTerminalIcon: draw('PaperTerminal', 'M3.5 4.5h17v15h-17Zm4 4.5 3 3-3 3', 'M12.5 14h4v2h-4Z'),
    PaletteIcon: draw('PaperProof', 'M3.5 3.5h17v17h-17ZM12 3.5v17M3.5 12h17', 'M4.5 4.5h6.5V11H4.5Z', [
      ['path', { d: 'M13 13h6.5v6.5H13Z', fill: 'currentColor', opacity: 0.18, stroke: 'none', key: 'tint' }],
    ]),
    TextQuoteIcon: draw('PaperQuote', 'M3.5 5.5h14M8.5 12h12m-12 6.5h12', 'M3.5 11h2v8.5h-2Z'),
    CheckIcon: draw('PaperCheck', check),
    ChevronDownIcon: draw('PaperChevronDown', 'm6 9 6 6 6-6'),
    ChevronUpIcon: draw('PaperChevronUp', 'm6 15 6-6 6 6'),
    ChevronLeftIcon: draw('PaperChevronLeft', 'M15 6 9 12l6 6'),
    ChevronRightIcon: draw('PaperChevronRight', 'm9 6 6 6-6 6'),
    // Messages and their actions
    CopyIcon: draw('PaperCopy', 'M9 9h11.5v11.5H9ZM15 9V3.5H3.5V15H9'),
    RotateCcwIcon: draw('PaperRetry', 'M4.5 12A7.5 7.5 0 1 0 6.7 6.7M6.75 2.75v4h4'),
    RotateCwIcon: draw('PaperRestart', 'M19.5 12a7.5 7.5 0 1 1-2.2-5.3m-.05-3.95v4h-4'),
    RefreshCwIcon: draw('PaperRefresh', 'M4.5 12a7.5 7.5 0 0 1 12.8-5.3m-.05-3.95v4h-4M19.5 12a7.5 7.5 0 0 1-12.8 5.3m.05 3.95v-4h4'),
    CornerDownRightIcon: draw('PaperFollowUp', 'M4.5 4v11H19m-3-4 4 4-4 4'),
    FileDiffIcon: draw('PaperDiff', sheet + 'M9.5 12.5h5M12 10v5M9.5 17.5h5'),
    MessageCircleQuestionIcon: draw('PaperQuestion', 'M3.5 4.5h17v12H10l-4.5 3.5v-3.5h-2ZM9.5 8.5v-2h5v3.75H12v1.25', 'M11 13h2v2h-2Z'),
    AlertTriangleIcon: triangleAlert,
    TriangleAlertIcon: triangleAlert,
    InfoIcon: draw('PaperInfo', 'M10.25 11H12v5.5m-1.75 0h3.5', 'M11 7h2v2h-2Z', [ring()]),
    CircleAlertIcon: draw('PaperAlert', 'M12 7.25v5.5', 'M11 14.75h2v2h-2Z', [ring()]),
    CheckCircle2Icon: circleCheck,
    CircleCheckIcon: circleCheck,
    OctagonXIcon: draw('PaperStopped', 'M8.25 3h7.5L21 8.25v7.5L15.75 21h-7.5L3 15.75v-7.5ZM9.5 9.5l5 5m0-5-5 5'),
    ArrowDownIcon: draw('PaperArrowDown', 'M12 4.5V18m-6.5-5.5L12 19l6.5-6.5'),
    ArrowUpIcon: draw('PaperArrowUp', 'M12 19.5V6m-6.5 5.5L12 5l6.5 6.5'),
    ArrowRightIcon: draw('PaperArrowRight', 'M4.5 12H18m-5.5-6.5L19 12l-6.5 6.5'),
    ArrowUpRightIcon: draw('PaperArrowOut', 'M7.5 7H17v9.5M6.5 17.5 16 8'),
    ExternalLinkIcon: draw('PaperExternal', 'M10.5 4.5h-6v15h15v-6M14 4h6v6m-1-5-8.5 8.5'),
    Code2Icon: draw('PaperSource', 'M8 7l-5 5 5 5m8-10 5 5-5 5M14 4.5l-4 15'),
    PlayIcon: draw('PaperPlay', 'M6.5 4.5v15l12-7.5Z'),
    SquareIcon: draw('PaperStop', 'M3.75 3.75h16.5v16.5H3.75Z'),
    ClockIcon: draw('PaperClock', 'M12 7v5h4', undefined, [ring(9)]),
    Loader2Icon: draw('PaperLoader', 'M20.5 12a8.5 8.5 0 1 1-5.9-8.1'),
    // Composer and its modes
    GripVerticalIcon: draw('PaperGrip', '', 'M7.5 3.5h3v3h-3Zm6 0h3v3h-3Zm-6 7h3v3h-3Zm6 0h3v3h-3Zm-6 7h3v3h-3Zm6 0h3v3h-3Z'),
    MapIcon: draw('PaperPlan', 'M3.5 6 9 3.5l6 2.5 5.5-2.5V18L15 20.5 9 18l-5.5 2.5ZM9 3.5V18m6-12v14.5'),
    ShieldCheckIcon: draw('PaperAsk', 'M12 3l7.5 2.75v6.75L12 21l-7.5-8.5V5.75Zm-3.25 8.5 2.5 2.5 4-4.5'),
    ShieldAlertIcon: draw('PaperFullAccess', 'M12 3l7.5 2.75v6.75L12 21l-7.5-8.5V5.75ZM12 7.5v4.5', 'M11 13.75h2v2h-2Z'),
    BotIcon: draw('PaperAuto', 'M4 8h16v11.5H4ZM12 8V4.5', 'M8 12h2.5v2.5H8Zm5.5 0H16v2.5h-2.5Z'),
    // Home, inspector and side-by-side chats
    GitPullRequestIcon: draw('PaperPullRequest', 'M4 4h4v4H4Zm0 12h4v4H4Zm12 0h4v4h-4ZM6 8v8m12 0V7h-4.5m1.5-2.5L12.5 7 15 9.5'),
    GaugeIcon: draw('PaperGauge', 'M4 16.4a8.5 8.5 0 1 1 16 0M12 13.5l4-4', 'M10.75 12.25h2.5v2.5h-2.5Z'),
    Maximize2Icon: draw('PaperExpand', 'M14.5 3.5h6v6M3.5 14.5v6h6M19.5 4.5 14 10M4.5 19.5 10 14'),
    Minimize2Icon: draw('PaperCollapse', 'M14 4v6h6M4 14h6v6m10.5-16.5L15 9M3.5 20.5 9 15'),
    // Attached files
    FileIcon: draw('PaperFile', sheet),
    FileTextIcon: draw('PaperFileText', sheet + 'M8.5 9h2.5m-2.5 3.5h7m-7 3.5h7'),
    FileCodeIcon: draw('PaperFileCode', sheet + 'M10 11.5l-2.5 2.75L10 17m4-5.5 2.5 2.75L14 17'),
    FileImageIcon: draw('PaperFileImage', sheet + 'M7.5 18l3.5-4.25 2.5 2.75 1.5-1.5 2.5 3', 'M8 9.5h2.5V12H8Z'),
    FileSpreadsheetIcon: draw('PaperFileSheet', sheet + 'M8 11h8v7H8Zm0 3.5h8M12 11v7'),
    FileArchiveIcon: draw('PaperFileArchive', sheet + 'M9.5 14.5h3v4h-3Z', 'M9 4.5h2v2H9Zm2 2h2v2h-2Zm-2 2h2v2H9Zm2 2h2v2h-2Z'),
    FileAudioIcon: draw('PaperFileAudio', sheet + 'M12.5 17v-6.5h3', 'M9 15h3.5v3.5H9Z'),
    FileVideoIcon: draw('PaperFileVideo', sheet, 'M10 11v7l5.5-3.5Z'),
    PresentationIcon: draw('PaperSlides', 'M2.5 4h19M4 4v11h16V4m-8 11v3.5m-4 2.5 4-2.5 4 2.5'),
    // Settings
    CircleUserRoundIcon: draw('PaperYou', 'M6.5 18.75 8.25 15.5h7.5l1.75 3.25', undefined, [
      ring(9), ['circle', { cx: 12, cy: 10, r: 3, key: 'head' }],
    ]),
    BookmarkIcon: draw('PaperBookmark', 'M5.5 3.5h13v17L12 16l-6.5 4.5Z'),
    LayersIcon: draw('PaperLayers', 'M12 3.5 21 8l-9 4.5L3 8Zm-9 8.5 9 4.5 9-4.5m-18 4 9 4.5 9-4.5'),
    WrenchIcon: draw('PaperWrench', 'M14.5 6.5 17.5 9.5 21 6a6 6 0 0 1-7.9 7.9L6 21l-3-3 7.1-7.1A6 6 0 0 1 18 3Z'),
    SlidersHorizontalIcon: draw('PaperAdvanced', 'M3.5 5.5h7.5m3 0h6.5M3.5 12H6m3 0h11.5m-17 6.5H13m3 0h4.5',
      'M11 3h3v5h-3Zm-5 6.5h3v5H6Zm7 6.5h3v5h-3Z'),
    ListOrderedIcon: draw('PaperOrder', 'M10.5 6h10m-10 6h10m-10 6h10M3.5 4.5h2V9m-2 4h3v2.5h-3V18h3'),
    KeyboardIcon: draw('PaperKeys', 'M2.5 5.5h19v13h-19ZM8 15.25h8',
      'M5.6 8h1.8v1.8H5.6Zm3.5 0h1.8v1.8H9.1Zm3.5 0h1.8v1.8h-1.8Zm3.5 0h1.8v1.8h-1.8Zm-8.75 3.25h1.8v1.8h-1.8Zm3.5 0h1.8v1.8h-1.8Zm3.5 0h1.8v1.8h-1.8Z'),
    HistoryIcon: draw('PaperHistory', 'M4.5 12A7.5 7.5 0 1 0 6.7 6.7M6.75 2.75v4h4M12 8.5V12h3.5'),
    EyeOffIcon: draw('PaperHidden', 'M2.5 12Q12 2 21.5 12 12 22 2.5 12ZM4 4l16 16', undefined, [
      ['circle', { cx: 12, cy: 12, r: 2.75, key: 'pupil' }],
    ]),
    DownloadIcon: draw('PaperDownload', 'M4 14.5v6h16v-6M12 3.5V15m-4.5-3.5L12 16l4.5-4.5'),
    ArrowDownToLineIcon: draw('PaperUpdate', 'M12 3.5V14m-5.5-4.5L12 15l5.5-5.5M5 20h14'),
    KeyRoundIcon: draw('PaperKey', 'M2.5 8h8v8h-8Zm8 4H21m-3.5 0v3.5M21 12v4'),
    LogInIcon: draw('PaperSignIn', 'M13.5 3.5h7v17h-7M3.5 12h10m-2.5-3.5 3.5 3.5-3.5 3.5'),
    Trash2Icon: draw('PaperTrash', 'M3.5 6h17M9 6V3.5h6V6M5.5 6l1 14.5h11l1-14.5M10 10.5v6m4-6v6'),
    BookOpenIcon: draw('PaperDocs', 'M12 20.5 9.5 18.5h-7v-14h7L12 6.5l2.5-2h7v14h-7L12 20.5Zm0-14v14'),
    StoreIcon: draw('PaperStore', 'M3.5 3.5h17L22 8.5H2ZM4 8.5v12h16v-12m-10.5 12v-6h5v6M9 3.5l-.5 5m6.5-5 .5 5'),
    PlugIcon: draw('PaperPlug', 'M9 2.5v5m6-5v5M6 7.5h12V12l-3.5 4h-5L6 12Zm6 8.5v5.5'),
    // Computer Use
    PersonStandingIcon: draw('PaperAccess', 'M5 8.5h14M12 8.5V14m-4 6.5 4-6.5 4 6.5', undefined, [
      ['circle', { cx: 12, cy: 4.5, r: 2, fill: 'currentColor', stroke: 'none', key: 'head' }],
    ]),
    WorkflowIcon: draw('PaperAutomation', 'M3.5 3.5h7v7h-7Zm10 10h7v7h-7ZM7 10.5V17h6.5'),
    LockIcon: draw('PaperLock', 'M4.5 10.5h15v10h-15ZM7.75 10.5V7.75a4.25 4.25 0 0 1 8.5 0v2.75', 'M11 14h2v3h-2Z'),
    AppWindowIcon: draw('PaperApps', 'M3 4.5h18v15H3ZM3 9h18', undefined, [
      ['path', { d: 'M4 5.5h16v2.5H4Z', fill: 'currentColor', opacity: 0.18, stroke: 'none', key: 'bar' }],
    ]),
    MousePointerClickIcon: draw('PaperClick', 'M9 9l11.5 4.75-5 1.75-1.75 5ZM7.5 3v2.5M3 7.5h2.5M4.25 4.25 6 6m4.75-1.75L9 6'),
    MousePointer2Icon: draw('PaperPointer', pointer),
  };
}
