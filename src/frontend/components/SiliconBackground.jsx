import { useEffect, useRef } from 'react';

const NODE_COUNT = 58;
const MAX_LINK_DISTANCE = 185;
const BASE_SPEED = 0.12;

function createNode(width, height, index) {
  const phase = index * 0.73;

  return {
    x: Math.random() * width,
    y: Math.random() * height,
    vx: Math.cos(phase) * BASE_SPEED,
    vy: Math.sin(phase) * BASE_SPEED,
    radius: 1.15 + (index % 3) * 0.25
  };
}

export default function SiliconBackground() {
  const canvasRef = useRef(null);
  const frameRef = useRef(0);
  const nodesRef = useRef([]);
  const sizeRef = useRef({ width: 0, height: 0, dpr: 1 });

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas.getContext('2d', { alpha: true });

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.max(1, window.devicePixelRatio || 1);
      const width = Math.floor(rect.width);
      const height = Math.floor(rect.height);

      sizeRef.current = { width, height, dpr };

      // Scaling the backing store by DPR keeps 1px strokes sharp on Retina/4K.
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      context.setTransform(dpr, 0, 0, dpr, 0, 0);

      if (!nodesRef.current.length) {
        nodesRef.current = Array.from({ length: NODE_COUNT }, (_, index) =>
          createNode(width, height, index)
        );
      }
    };

    const draw = () => {
      const { width, height } = sizeRef.current;
      const nodes = nodesRef.current;

      // Refs keep animation data outside React state, avoiding render churn.
      context.clearRect(0, 0, width, height);
      context.fillStyle = '#f8f8f6';
      context.fillRect(0, 0, width, height);

      context.lineWidth = 1;

      for (const node of nodes) {
        node.x += node.vx;
        node.y += node.vy;

        if (node.x < -20) node.x = width + 20;
        if (node.x > width + 20) node.x = -20;
        if (node.y < -20) node.y = height + 20;
        if (node.y > height + 20) node.y = -20;
      }

      for (let i = 0; i < nodes.length; i += 1) {
        const source = nodes[i];

        for (let j = i + 1; j < nodes.length; j += 1) {
          const target = nodes[j];
          const dx = source.x - target.x;
          const dy = source.y - target.y;
          const distance = Math.hypot(dx, dy);

          if (distance > MAX_LINK_DISTANCE) continue;

          const opacity = (1 - distance / MAX_LINK_DISTANCE) * 0.22;
          context.strokeStyle = `rgba(98, 106, 118, ${opacity})`;
          context.beginPath();
          context.moveTo(source.x, source.y);
          context.lineTo(target.x, target.y);
          context.stroke();
        }
      }

      for (const node of nodes) {
        context.fillStyle = 'rgba(82, 90, 102, 0.34)';
        context.beginPath();
        context.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
        context.fill();
      }

      frameRef.current = window.requestAnimationFrame(draw);
    };

    resize();
    frameRef.current = window.requestAnimationFrame(draw);
    window.addEventListener('resize', resize, { passive: true });

    return () => {
      window.removeEventListener('resize', resize);
      window.cancelAnimationFrame(frameRef.current);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: -1,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        background: '#f8f8f6'
      }}
    />
  );
}
