function joinClasses(...classes) {
  return classes.filter(Boolean).join(' ')
}

export function Card({ className = '', ...props }) {
  return (
    <div
      className={joinClasses('border border-slate-200 bg-white text-slate-900', className)}
      {...props}
    />
  )
}

export function CardContent({ className = '', ...props }) {
  return <div className={className} {...props} />
}
