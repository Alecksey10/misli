export type Point = { x: number; y: number };

export interface TestItem {
  id: string;
  type: 'shape' | 'graph';
  title: string;
  fullPath: Point[];       // Complete true contour points
  maskRegion: {            // Region occluded by semi-transparent mask
    startX: number;
    endX: number;
    startY: number;
    endY: number;
  };
  hiddenSegment: Point[];  // The exact segment that needs to be redrawn
}

const generateSymmetricShape = (index: number): TestItem => {
  const points: Point[] = [];
  const cx = 400;
  const cy = 250;
  const rx = 140 + (index % 3) * 20;
  const ry = 100 + ((index * 7) % 30);
  
  // Create an ellipse/polygon with some modulation
  const steps = 80;
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    const mod = 1 + 0.1 * Math.sin(angle * 4);
    const x = cx + rx * Math.cos(angle) * mod;
    const y = cy + ry * Math.sin(angle) * mod;
    points.push({ x, y });
  }

  // Mask region on the right side
  const maskStartX = cx + 20;
  const maskEndX = cx + rx + 30;
  const hiddenSegment = points.filter(p => p.x >= maskStartX && p.x <= maskEndX);

  return {
    id: `shape-${index}`,
    type: 'shape',
    title: `Симметричная фигура #${index + 1}`,
    fullPath: points,
    maskRegion: {
      startX: maskStartX,
      endX: maskEndX,
      startY: cy - ry - 20,
      endY: cy + ry + 20,
    },
    hiddenSegment,
  };
};

const generateFunctionGraph = (index: number): TestItem => {
  const points: Point[] = [];
  const startX = 150;
  const endX = 650;
  const width = endX - startX;
  const cy = 250;

  // Randomized function parameters
  const freq = 1 + (index % 3) * 0.5;
  const amp = 50 + (index * 15) % 40;
  const phase = (index * 0.5);

  for (let i = 0; i <= 100; i++) {
    const t = i / 100;
    const x = startX + t * width;
    // Composite function: sine + polynomial term
    const y = cy - (amp * Math.sin(t * Math.PI * freq + phase) + 20 * Math.cos(t * Math.PI * 2));
    points.push({ x, y });
  }

  // Mask region in the middle/right
  const maskStartX = startX + width * 0.4;
  const maskEndX = startX + width * 0.8;
  const hiddenSegment = points.filter(p => p.x >= maskStartX && p.x <= maskEndX);

  return {
    id: `graph-${index}`,
    type: 'graph',
    title: `График функции #${index + 1} (f = sin + cos)`,
    fullPath: points,
    maskRegion: {
      startX: maskStartX,
      endX: maskEndX,
      startY: cy - amp - 40,
      endY: cy + amp + 40,
    },
    hiddenSegment,
  };
};

export const generateTestItems = (count: number, modeId: string): TestItem[] => {
  const items: TestItem[] = [];
  for (let i = 0; i < count; i++) {
    if (modeId === 'symmetric-shapes') {
      items.push(generateSymmetricShape(i));
    } else if (modeId === 'function-graphs') {
      items.push(generateFunctionGraph(i));
    } else {
      // standard or timed mix
      if (i % 2 === 0) {
        items.push(generateSymmetricShape(i));
      } else {
        items.push(generateFunctionGraph(i));
      }
    }
  }
  return items;
};
