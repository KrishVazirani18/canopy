// Paper's square caps and angular outlines, drawn on the same 24-unit grid as the toolbar.
function permissionIcon(path: string) {
  return function PermissionIcon({ className, size = 24 }: { className?: string; size?: number }) {
    return (
      <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"
        strokeLinecap="square" strokeLinejoin="miter" strokeMiterlimit={3} className={className}>
        <path d={path} />
      </svg>
    );
  };
}

// Approval reply, edit mark, outline, automatic routing, and unlocked access.
export const ApprovalIcon = permissionIcon('M3.5 4.5h17v12H10l-4.5 3.5v-3.5h-2ZM8.5 10.5l2.5 2.5 4.5-4.5');
export const EditPermissionIcon = permissionIcon('M4 15.5 15.5 4 20 8.5 8.5 20H4Zm9-9 4.5 4.5M13 20h7');
export const PlanModeIcon = permissionIcon('M4 5.5h1m-1 6.5h1m-1 6.5h1m4-13h11M9 12h8m-8 6.5h5');
export const AutoModeIcon = permissionIcon('M3.5 12H7l6-6h7m-3-3 3 3-3 3M7 12l6 6h7m-3-3 3 3-3 3');
export const FullAccessIcon = permissionIcon('M4.5 10.5h15v10h-15ZM8 10.5V6.5L10.5 4h5L18 6.5M12 14.5v2');
