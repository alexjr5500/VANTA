import type { ButtonHTMLAttributes, ReactNode } from 'react';

export function ConsolePage({ title, description, actions, children }: {
  title: string; description?: string; actions?: ReactNode; children: ReactNode;
}) {
  return <div className="vc-page">
    <div className="vc-toolbar justify-between">
      <div className="min-w-0">
        <h2 className="vc-page-heading">{title}</h2>
        {description && <p className="mt-1 text-console-text-2">{description}</p>}
      </div>
      {actions && <div className="vc-toolbar">{actions}</div>}
    </div>
    {children}
  </div>;
}

export function ConsoleButton({ variant = 'secondary', className = '', type = 'button', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger';
}) {
  return <button {...props} type={type} data-variant={variant} className={`vc-button ${className}`} />;
}

export function ConsoleToolbar({ label, children }: { label: string; children: ReactNode }) {
  return <div role="group" aria-label={label} className="vc-toolbar">{children}</div>;
}

export function ConsoleField({ id, label, help, children }: {
  id: string; label: string; help?: string; children: ReactNode;
}) {
  return <div className="vc-field">
    <label htmlFor={id} className="vc-field-label">{label}</label>
    {children}
    {help && <p id={id + '-help'} className="vc-field-help">{help}</p>}
  </div>;
}

export function ConsoleTableRegion({ label, children }: { label: string; children: ReactNode }) {
  return <div role="region" aria-label={label} tabIndex={0} className="vc-table-scroll">{children}</div>;
}
