export default function SandboxLayout({ children }: LayoutProps<"/sandbox">) {
  return (
    <div className="flex min-h-screen flex-1 flex-col bg-background text-foreground">
      {children}
    </div>
  );
}
