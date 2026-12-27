import "./style.css";
export const metadata = {
  title: "WebhookFlow | Delivery console",
  description: "Route, inspect and recover webhook deliveries.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
