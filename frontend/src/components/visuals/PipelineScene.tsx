import { useEffect, useId, type ReactNode } from "react";
import type { NodeState, PipelineScene as Scene } from "./three/pipelineScene";
import { useLazyScene } from "./three/useLazyScene";

export interface PipelineNode {
  label: string;
  state: NodeState;
  detail?: string;
}

const STATE_TEXT: Record<NodeState, string> = { done: "done", active: "in progress", idle: "waiting", error: "failed" };

/** 3D processing / status pipeline. The node list below the scene carries the same information as text. */
export function PipelineScene({ title, description, nodes, flow = true, children }: {
  title: string;
  description?: ReactNode;
  nodes: PipelineNode[];
  flow?: boolean;
  children?: ReactNode;
}) {
  const id = useId();
  const { canvas, watch, scene } = useLazyScene<Scene>(
    (el) => import("./three/pipelineScene").then((m) => m.createPipelineScene(el)),
  );
  const key = nodes.map((n) => n.state).join("|");

  useEffect(() => {
    scene?.update(nodes.map((n) => n.state), flow);
  }, [scene, key, flow]);

  return (
    <section className="spatial-data spatial-pipeline" aria-labelledby={id}>
      <header className="spatial-data-head">
        <div>
          <h2 id={id}>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        {children}
      </header>
      <div ref={watch} className="spatial-stage">
        <canvas ref={canvas} className="spatial-canvas spatial-pipeline-canvas" aria-hidden="true" hidden={!scene} />
      </div>
      <ol className="spatial-steps" role="status">
        {nodes.map((n) => (
          <li key={n.label} data-state={n.state}>
            <span>{n.label}</span>
            <small>{n.detail ?? STATE_TEXT[n.state]}</small>
          </li>
        ))}
      </ol>
    </section>
  );
}
