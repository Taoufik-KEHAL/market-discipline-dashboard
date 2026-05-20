const variants = {
  default: 'bg-slate-900 text-white hover:bg-slate-800',
  destructive: 'bg-red-700 text-white hover:bg-red-800',
  outline:
    'border border-slate-300 bg-white text-slate-900 hover:bg-slate-100',
}

function joinClasses(...classes) {
  return classes.filter(Boolean).join(' ')
}

export function Button({
  className = '',
  variant = 'default',
  type = 'button',
  ...props
}) {
  return (
    <button
      type={type}
      className={joinClasses(
        'inline-flex items-center justify-center font-medium transition-colors disabled:pointer-events-none disabled:opacity-50',
        variants[variant] ?? variants.default,
        className,
      )}
      {...props}
    />
  )
}
