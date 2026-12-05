import React from 'react';

interface ExpandableDrawerProps {
  expanded: boolean;
  children: React.ReactNode;
  className?: string;
}

export const ExpandableDrawer: React.FC<ExpandableDrawerProps> = ({
  expanded,
  children,
  className = '',
}) => {
  return (
    <div
      className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
        expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
      } ${className}`}
      aria-hidden={!expanded}
    >
      <div className="overflow-hidden">{children}</div>
    </div>
  );
};
