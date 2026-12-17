import React from 'react';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  padding?: 'none' | 'sm' | 'md' | 'lg';
}

export function Card({ padding = 'md', className = '', children, ...rest }: CardProps) {
  const paddings = {
    none: '',
    sm: 'p-4',
    md: 'p-5 sm:p-6',
    lg: 'p-6 sm:p-8',
  };

  return (
    <div
      className={`rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] ${paddings[padding]} ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}
