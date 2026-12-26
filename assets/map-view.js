export class MapView {
    canvas;
    onSelect;
    context;
    regions = [];
    labels = [];
    dense = false;
    pointers = new Map();
    position = { x: 0, y: 0, scale: 1 };
    home = [0, 0, 1, 1];
    active = '';
    hover = '';
    animation = 0;
    drag = 0;
    velocity = { x: 0, y: 0 };
    movedAt = 0;
    width = 1;
    height = 1;
    constructor(canvas, onSelect) {
        this.canvas = canvas;
        this.onSelect = onSelect;
        this.context = canvas.getContext('2d');
        new ResizeObserver(() => {
            const { width, height } = canvas.getBoundingClientRect();
            this.width = Math.max(1, width);
            this.height = Math.max(1, height);
            const ratio = devicePixelRatio || 1;
            canvas.width = Math.round(this.width * ratio);
            canvas.height = Math.round(this.height * ratio);
            this.fit();
        }).observe(canvas);
        // A normal swipe must scroll past the map. Opt in to touch dragging and pinch to zoom.
        const touch = canvas.parentElement?.querySelector('[data-map-touch]');
        const setDrag = (active) => {
            canvas.classList.toggle('touch-drag', active);
            if (touch) {
                touch.setAttribute('aria-pressed', String(active));
                touch.textContent = active ? '完成' : '拖曳';
                touch.setAttribute('aria-label', active ? '完成拖曳，恢復頁面捲動' : '觸控拖曳地圖');
            }
        };
        touch?.addEventListener('click', () => setDrag(!canvas.classList.contains('touch-drag')));
        canvas.addEventListener('wheel', event => {
            if (document.activeElement !== canvas || event.ctrlKey)
                return;
            event.preventDefault();
            const { x, y } = this.local(event);
            this.zoom(Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.035 : 0.0015)), x, y);
        }, { passive: false });
        canvas.addEventListener('pointerdown', event => {
            if (event.button !== 0)
                return;
            cancelAnimationFrame(this.animation);
            this.pointers.set(event.pointerId, this.local(event));
            canvas.setPointerCapture(event.pointerId);
            this.drag = this.pointers.size > 1 ? 8 : 0;
            this.movedAt = performance.now();
            this.velocity = { x: 0, y: 0 };
        });
        canvas.addEventListener('pointermove', event => this.move(event));
        canvas.addEventListener('pointerup', event => this.release(event, true));
        canvas.addEventListener('pointercancel', event => this.release(event, false));
        canvas.addEventListener('pointerleave', () => this.highlight(''));
        canvas.addEventListener('keydown', event => {
            const shifts = {
                ArrowLeft: [45, 0], ArrowRight: [-45, 0], ArrowUp: [0, 45], ArrowDown: [0, -45],
            };
            if (event.ctrlKey || event.metaKey || event.altKey)
                return;
            if (event.key === '+' || event.key === '=')
                this.zoom(1.3);
            else if (event.key === '-')
                this.zoom(1 / 1.3);
            else if (event.key === 'Escape') {
                setDrag(false);
                canvas.blur();
            }
            else if (event.key === 'Home')
                this.fit();
            else if (shifts[event.key])
                this.pan(...shifts[event.key]);
            else
                return;
            event.preventDefault();
        });
    }
    local(event) {
        const { left, top } = this.canvas.getBoundingClientRect();
        return { x: event.clientX - left, y: event.clientY - top };
    }
    move(event) {
        const next = this.local(event);
        const previous = this.pointers.get(event.pointerId);
        if (!previous) {
            this.highlight(this.hit(next.x, next.y)?.id ?? '');
            return;
        }
        const other = [...this.pointers].find(([id]) => id !== event.pointerId)?.[1];
        this.pointers.set(event.pointerId, next);
        const dx = next.x - previous.x, dy = next.y - previous.y;
        this.drag += Math.hypot(dx, dy);
        if (event.pointerType === 'touch' && !this.canvas.classList.contains('touch-drag'))
            return;
        this.movedAt = performance.now();
        if (other) {
            const before = Math.hypot(previous.x - other.x, previous.y - other.y);
            const after = Math.hypot(next.x - other.x, next.y - other.y);
            if (before > 0)
                this.zoom(after / before, (previous.x + other.x) / 2, (previous.y + other.y) / 2);
            this.pan(dx / 2, dy / 2);
            this.drag = Math.max(this.drag, 8);
            this.velocity = { x: 0, y: 0 };
            return;
        }
        this.velocity = { x: dx, y: dy };
        this.pan(dx, dy);
    }
    release(event, select) {
        if (!this.pointers.delete(event.pointerId) || this.pointers.size || !select)
            return;
        if (this.drag < 6) {
            const { x, y } = this.local(event);
            const area = this.hit(x, y);
            if (area)
                this.onSelect(area);
        }
        else if (performance.now() - this.movedAt < 90 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
            const step = () => {
                this.velocity.x *= 0.87;
                this.velocity.y *= 0.87;
                if (Math.hypot(this.velocity.x, this.velocity.y) < 0.4)
                    return;
                this.pan(this.velocity.x, this.velocity.y);
                this.animation = requestAnimationFrame(step);
            };
            this.animation = requestAnimationFrame(step);
        }
    }
    /**
     * `insets` moves far-off areas (e.g. Kinmen, Matsu) by [dx, dy] and frames them, so the main island can be drawn larger.
     * `insetKey` names the inset an area belongs to (default: its own name), so many small areas (villages) share one frame.
     */
    setRegions(areas, color, bounds, active, refit, insets = {}, insetKey = area => area.name) {
        const groups = new Map();
        for (const area of areas) {
            const key = insetKey(area);
            if (!insets[key] || !area.box)
                continue;
            const box = groups.get(key);
            groups.set(key, box ? [Math.min(box[0], area.box[0]), Math.min(box[1], area.box[1]), Math.max(box[2], area.box[2]), Math.max(box[3], area.box[3])] : area.box);
        }
        const framed = new Set();
        this.dense = areas.length > 1500;
        this.regions = areas.flatMap(area => {
            if (!area.shape)
                return [];
            const key = insetKey(area);
            const shift = insets[key];
            if (!shift)
                return [{ area, path: new Path2D(area.shape), color: color(area), point: area.point }];
            const [dx, dy] = shift;
            const path = new Path2D();
            path.addPath(new Path2D(area.shape), new DOMMatrix().translate(dx, dy));
            const box = framed.has(key) ? undefined : groups.get(key);
            framed.add(key);
            const pad = 40;
            return [{ area, path, color: color(area), point: area.point ? [area.point[0] + dx, area.point[1] + dy] : undefined,
                    frame: box ? [box[0] + dx - pad, box[1] + dy - pad, box[2] + dx + pad, box[3] + dy + pad] : undefined }];
        });
        const moved = this.regions.flatMap(region => region.frame ? [region.frame] : []);
        this.home = moved.length ? boundsOf([
            ...areas.filter(area => !insets[insetKey(area)]),
            ...moved.map(frame => ({ id: '', name: '', box: frame })),
        ]) : bounds;
        this.active = active;
        if (refit)
            this.fit();
        else
            this.draw();
    }
    fit() {
        cancelAnimationFrame(this.animation);
        const [left, top, right, bottom] = this.home;
        const scale = Math.min(this.width * 0.87 / Math.max(1, right - left), this.height * 0.86 / Math.max(1, bottom - top));
        this.position = { x: this.width / 2 - (left + right) * scale / 2, y: this.height / 2 - (top + bottom) * scale / 2, scale };
        this.draw();
    }
    zoom(amount, x = this.width / 2, y = this.height / 2) {
        const { scale } = this.position;
        const next = Math.max(0.03, Math.min(160, scale * amount));
        if (!Number.isFinite(next))
            return;
        const ratio = next / scale;
        this.position = { x: x - (x - this.position.x) * ratio, y: y - (y - this.position.y) * ratio, scale: next };
        this.draw();
    }
    pan(dx, dy) {
        this.position.x += dx;
        this.position.y += dy;
        this.draw();
    }
    hit(x, y) {
        const label = this.labels.find(label => Math.abs(x - label.x) <= label.half && Math.abs(y - label.y) <= 8);
        if (label)
            return label.area;
        const { context, position } = this;
        context.save();
        context.resetTransform();
        const pointX = (x - position.x) / position.scale;
        const pointY = (y - position.y) / position.scale;
        const choice = this.regions.find(({ path }) => context.isPointInPath(path, pointX, pointY, 'evenodd'));
        context.restore();
        return choice?.area;
    }
    highlight(id) {
        if (this.hover === id)
            return;
        this.hover = id;
        this.canvas.style.cursor = id ? 'pointer' : 'grab';
        this.draw();
    }
    draw() {
        const { context, canvas, position } = this;
        const ratio = canvas.width / this.width;
        context.resetTransform();
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.setTransform(position.scale * ratio, 0, 0, position.scale * ratio, position.x * ratio, position.y * ratio);
        for (const { path, color } of this.regions) {
            context.fillStyle = color;
            // Thousands of villages: hairline borders, or the white outlines wash out the colours at national scale.
            context.strokeStyle = this.dense ? 'rgba(237, 233, 218, .55)' : '#ede9da';
            context.lineWidth = (this.dense ? 0.4 : 0.95) / position.scale;
            context.fill(path, 'evenodd');
            context.stroke(path);
        }
        // Keep the fill reserved for election data, including when a region is selected.
        for (const id of [this.active, this.hover]) {
            if (!id)
                continue;
            const region = this.regions.find(item => item.area.id === id);
            if (!region)
                continue;
            context.strokeStyle = '#fff';
            context.lineWidth = 4 / position.scale;
            context.stroke(region.path);
            context.strokeStyle = '#101622';
            context.lineWidth = 2 / position.scale;
            context.stroke(region.path);
        }
        context.setLineDash([4 / position.scale, 3 / position.scale]);
        context.strokeStyle = '#9a9a8c';
        for (const { frame } of this.regions)
            if (frame)
                context.strokeRect(frame[0], frame[1], frame[2] - frame[0], frame[3] - frame[1]);
        context.setLineDash([]);
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        context.font = '600 12px system-ui, sans-serif';
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        this.labels = [];
        // Place the selected area and the six municipalities first. Short leaders keep adjacent names apart.
        const priority = (area) => area.id === this.active ? 3
            : /^(臺北市|新北市|桃園市|臺中市|臺南市|高雄市)$/.test(area.name) ? 2 : area.id === this.hover ? 1 : 0;
        const named = this.regions.filter(region => region.point).sort((a, b) => priority(b.area) - priority(a.area));
        for (const { area, point } of named) {
            if (!point)
                continue;
            const px = point[0] * position.scale + position.x;
            const py = point[1] * position.scale + position.y;
            if (px < 0 || py < 0 || px > this.width || py > this.height)
                continue;
            const half = context.measureText(area.name).width / 2 + 3;
            const offsets = priority(area) ? [[0, 0], [0, -19], [0, 19], [48, 0], [-48, 0], [44, -22], [-44, 22]] : [[0, 0]];
            const label = offsets.map(([dx, dy]) => ({
                x: Math.min(this.width - half, Math.max(half, px + dx)),
                y: Math.min(this.height - 10, Math.max(10, py + dy)),
            })).find(({ x, y }) => !this.labels.some(old => Math.abs(old.x - x) < old.half + half && Math.abs(old.y - y) < 18));
            if (!label)
                continue;
            const { x, y } = label;
            this.labels.push({ area, x, y, half });
            if (Math.hypot(px - x, py - y) > 10) {
                context.beginPath();
                context.moveTo(px, py);
                context.lineTo(x, y);
                context.strokeStyle = '#172b31';
                context.lineWidth = 1;
                context.stroke();
            }
            context.strokeStyle = '#f3eee0';
            context.lineWidth = 2.7;
            context.strokeText(area.name, x, y);
            context.fillStyle = '#172b31';
            context.fillText(area.name, x, y);
        }
    }
}
export function boundsOf(areas) {
    const boxes = areas.flatMap(area => area.box ? [area.box] : []);
    if (!boxes.length)
        return [0, 0, 1, 1];
    return [Math.min(...boxes.map(box => box[0])), Math.min(...boxes.map(box => box[1])),
        Math.max(...boxes.map(box => box[2])), Math.max(...boxes.map(box => box[3]))];
}
