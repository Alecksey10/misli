// generator.ts
export type Point = { x: number; y: number };
export type ShapeData = {
    fullPath: Point[];
    name: string;
};

const generateCircle = (radius: number, centerX: number, centerY: number): Point[] => {
    const points: Point[] = [];
    for (let i = 0; i <= 60; i++) {
        const theta = (i / 60) * Math.PI * 2;
        points.push({ x: centerX + radius * Math.cos(theta), y: centerY + radius * Math.sin(theta) });
    }
    return points;
};

const generateSpiral = (): Point[] => {
    const points: Point[] = [];
    for (let i = 0; i <= 100; i++) {
        const t = i / 100;
        const r = 0.1 + 0.3 * t;
        points.push({ x: 0.5 + r * Math.cos(t * 15), y: 0.5 + r * Math.sin(t * 15) });
    }
    return points;
};

export const generateShape = (seed: number): ShapeData => {
    const shapes = ['circle', 'spiral', 'sinusoid'];
    const choice = shapes[seed % shapes.length];
    
    if (choice === 'circle') return { fullPath: generateCircle(0.3, 0.5, 0.5), name: 'Circle' };
    if (choice === 'spiral') return { fullPath: generateSpiral(), name: 'Spiral' };
    
    const points: Point[] = [];
    for (let i = 0; i <= 60; i++) {
        const t = i / 60;
        points.push({ x: 0.1 + t * 0.8, y: 0.5 + 0.3 * Math.sin(t * Math.PI * 4) * Math.exp(-t * 2) });
    }
    return { fullPath: points, name: 'Damped Sinusoid' };
};
