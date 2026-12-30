import { Component } from "react";
import type { ReactNode } from "react";

export class RouteErrorBoundary extends Component<{children:ReactNode},{failed:boolean}> {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){return this.state.failed?<main className="app-container py-12 space-y-4"><h1 className="text-xl font-bold">Could not open this page</h1><p role="alert">Check your connection and try again.</p><button className="app-button-primary" onClick={()=>window.location.reload()}>Reload page</button></main>:this.props.children;}
}
