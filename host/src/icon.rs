// The phone and lens shared by the host, controller and README. build.rs includes this painter.

type Point = [f32; 2];

fn length(x: f32, y: f32) -> f32 { (x * x + y * y).sqrt() }

#[derive(Clone, Copy)]
enum Shape {
    Rect { center: Point, half: Point, radius: f32 },
    Circle { center: Point, radius: f32 },
    Ellipse { center: Point, radii: Point },
}

impl Shape {
    fn distance(self, [x, y]: Point) -> f32 {
        match self {
            Self::Rect { center: [cx, cy], half: [hx, hy], radius } => {
                let dx = (x - cx).abs() - hx + radius;
                let dy = (y - cy).abs() - hy + radius;
                length(dx.max(0.0), dy.max(0.0)) + dx.max(dy).min(0.0) - radius
            }
            Self::Circle { center: [cx, cy], radius } => length(x - cx, y - cy) - radius,
            Self::Ellipse { center: [cx, cy], radii: [rx, ry] } => {
                let dx = (x - cx) / rx;
                let dy = (y - cy) / ry;
                let norm = length(dx, dy);
                // Divide the implicit contour by its slope at the edge.
                if norm == 0.0 { -rx.min(ry) } else { norm * (norm - 1.0) / length(dx / rx, dy / ry) }
            }
        }
    }
}

const TILE: Shape = Shape::Rect { center: [256.0, 256.0], half: [256.0, 256.0], radius: 115.0 };
const PHONE: Shape = Shape::Rect { center: [181.0, 256.0], half: [85.0, 150.0], radius: 32.0 };
const LENS_CENTER: Point = [266.0, 256.0];
const LENS: Shape = Shape::Circle { center: LENS_CENTER, radius: 150.0 };
const WHITE: u32 = 0xffffff;

// Store premultiplied pixels for source-over and for the filter passes.
#[derive(Clone, Copy, Default)]
struct Pixel([f32; 4]);

impl Pixel {
    fn color(rgb: u32, alpha: f32) -> Self {
        let channel = |shift| ((rgb >> shift) & 255u32) as f32 / 255.0 * alpha;
        Self([channel(16), channel(8), channel(0), alpha])
    }

    fn opacity(self, alpha: f32) -> Self { Self(self.0.map(|c| c * alpha)) }

    fn over(&mut self, source: Self) {
        let keep = 1.0 - source.0[3];
        for (dst, src) in self.0.iter_mut().zip(source.0) {
            *dst = src + *dst * keep;
        }
    }

    fn map_rgb(&mut self, transfer: impl Fn(f32) -> f32) {
        let alpha = self.0[3];
        if alpha > 0.0 {
            for channel in &mut self.0[..3] {
                *channel = transfer((*channel / alpha).clamp(0.0, 1.0)) * alpha;
            }
        }
    }

    fn bytes(self) -> [u8; 4] {
        let [r, g, b, a] = self.0;
        let byte = |c: f32| (c.clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
        let alpha = byte(a);
        if alpha == 0 { [0; 4] } else { [byte(r / a), byte(g / a), byte(b / a), alpha] }
    }
}

#[derive(Clone, Copy)]
struct View {
    side: usize,
    step: f32,
    origin: Point,
}

impl View {
    fn new(size: u32) -> Self { Self::centered(size, size as f32, size as f32 / 2.0) }

    fn centered(size: u32, tile_size: f32, center_y: f32) -> Self {
        let step = 512.0 / tile_size;
        Self { side: size as usize, step, origin: [256.0 - size as f32 / 2.0 * step, 256.0 - center_y * step] }
    }

    fn zoom(self, scale: f32) -> Self {
        Self { step: self.step / scale, origin: self.origin.map(|v| 256.0 + (v - 256.0) / scale), ..self }
    }

    fn samples(self) -> impl Iterator<Item = Point> {
        (0..self.side).flat_map(move |y| {
            let py = self.origin[1] + (y as f32 + 0.5) * self.step;
            (0..self.side).map(move |x| [self.origin[0] + (x as f32 + 0.5) * self.step, py])
        })
    }

    fn coverage(self, distance: f32) -> f32 { (0.5 - distance / self.step).clamp(0.0, 1.0) }

    fn band(self, distance: f32, inner: f32, outer: f32) -> f32 {
        self.coverage(distance - outer) - self.coverage(distance + inner)
    }
}

struct Layer {
    view: View,
    pixels: Vec<Pixel>,
}

impl Layer {
    fn new(view: View) -> Self { Self { view, pixels: vec![Pixel::default(); view.side * view.side] } }

    fn paint(&mut self, distance: impl Fn(Point) -> f32, paint: impl Fn(Point) -> Pixel) {
        let view = self.view;
        self.cover(|p| view.coverage(distance(p)), paint);
    }

    fn cover(&mut self, coverage: impl Fn(Point) -> f32, paint: impl Fn(Point) -> Pixel) {
        let view = self.view;
        for (pixel, point) in self.pixels.iter_mut().zip(view.samples()) {
            let cover = coverage(point);
            if cover > 0.0 { pixel.over(paint(point).opacity(cover)); }
        }
    }

    fn fill(&mut self, shape: Shape, rgb: u32, alpha: f32) {
        let paint = Pixel::color(rgb, alpha);
        self.paint(|p| shape.distance(p), |_| paint);
    }

    fn stroke(&mut self, shape: Shape, width: f32, rgb: u32, alpha: f32) {
        let view = self.view;
        let half = width / 2.0;
        let paint = Pixel::color(rgb, alpha);
        self.cover(|p| view.band(shape.distance(p), half, half), |_| paint);
    }

    fn clip(&mut self, distance: impl Fn(Point) -> f32) {
        let view = self.view;
        for (pixel, point) in self.pixels.iter_mut().zip(view.samples()) {
            *pixel = pixel.opacity(view.coverage(distance(point)));
        }
    }

    fn over(&mut self, source: Self) {
        for (dst, src) in self.pixels.iter_mut().zip(source.pixels) { dst.over(src); }
    }

    fn blurred(&mut self, sigma: f32, opacity: f32, draw: impl FnOnce(&mut Self)) {
        let blur = Blur::new(self.view, sigma);
        let mut layer = Self::new(blur.view);
        draw(&mut layer);
        for pixel in &mut layer.pixels {
            pixel.map_rgb(|c| c * (c * (0.305306011 * c + 0.682171111) + 0.012522878));
        }
        blur.apply(&mut layer.pixels, |p| p.0, Pixel);
        for (dst, mut src) in self.pixels.iter_mut().zip(blur.crop(&layer.pixels)) {
            src.map_rgb(|l| {
                let s1 = l.sqrt();
                let s2 = s1.sqrt();
                let s3 = s2.sqrt();
                (0.662002687 * s1 + 0.684122060 * s2 - 0.323583601 * s3 - 0.0225411470 * l).clamp(0.0, 1.0)
            });
            dst.over(src.opacity(opacity));
        }
    }

    fn blurred_mask(&mut self, sigma: f32, paint: Pixel, coverage: impl Fn(View, Point) -> f32) {
        // Filtering a solid colour only changes its alpha.
        let blur = Blur::new(self.view, sigma);
        let mut mask: Vec<_> = blur.view.samples().map(|p| [coverage(blur.view, p)]).collect();
        blur.apply(&mut mask, |p| p, |p| p);
        for (dst, [a]) in self.pixels.iter_mut().zip(blur.crop(&mask)) {
            dst.over(paint.opacity(a));
        }
    }

    fn bytes(self) -> Vec<u8> { self.pixels.into_iter().flat_map(Pixel::bytes).collect() }
}

struct Blur {
    view: View,
    radius: usize,
    outer: f32,
    margin: usize,
}

impl Blur {
    fn new(view: View, sigma: f32) -> Self {
        let sigma = sigma / view.step;
        let variance = sigma * sigma / 3.0;
        let radius = (((1.0 + 12.0 * variance).sqrt() - 1.0) / 2.0) as usize;
        let r = radius as f32;
        // Weight the outer samples so each box carries one third of the filter's variance.
        let outer = (2.0 * r + 1.0) * (variance - r * (r + 1.0) / 3.0)
            / (2.0 * ((r + 1.0) * (r + 1.0) - variance));
        let margin = 3 * (radius + 1);
        let view = View { side: view.side + 2 * margin, origin: view.origin.map(|v| v - margin as f32 * view.step), ..view };
        Self { view, radius, outer, margin }
    }

    fn crop<'a, T: Copy>(&self, pixels: &'a [T]) -> impl Iterator<Item = T> + 'a {
        let margin = self.margin;
        let side = self.view.side;
        pixels.chunks_exact(side).skip(margin).take(side - 2 * margin)
            .flat_map(move |row| row[margin..side - margin].iter().copied())
    }

    fn apply<const N: usize, T: Copy + Default>(&self, pixels: &mut [T], channels: impl Fn(T) -> [f32; N], pixel: impl Fn([f32; N]) -> T) {
        let mut pass = vec![T::default(); pixels.len()];
        for _ in 0..3 {
            self.pass(pixels, &mut pass, &channels, &pixel);
            self.pass(&pass, pixels, &channels, &pixel);
        }
    }

    fn pass<const N: usize, T: Copy>(&self, input: &[T], output: &mut [T], channels: impl Fn(T) -> [f32; N], pixel: impl Fn([f32; N]) -> T) {
        let Self { view: View { side, .. }, radius, outer, .. } = *self;
        let norm = 1.0 / (2.0 * radius as f32 + 1.0 + 2.0 * outer);
        let blank = [0.0; N];
        for (y, row) in input.chunks_exact(side).enumerate() {
            let at = |x| row.get(x).copied().map(&channels).unwrap_or(blank);
            let mut sum = blank;
            for &sample in &row[..=radius] {
                for (total, c) in sum.iter_mut().zip(channels(sample)) { *total += c; }
            }
            for x in 0..side {
                let left = at(x.wrapping_sub(radius + 1));
                let right = at(x + radius + 1);
                let leaving = at(x.wrapping_sub(radius));
                // Transpose the output so both passes slide along contiguous rows.
                output[x * side + y] = pixel(std::array::from_fn(|i| {
                    let value = (sum[i] + outer * (left[i] + right[i])) * norm;
                    sum[i] += right[i] - leaving[i];
                    value.max(0.0)
                }));
            }
        }
    }
}

type Stop = (f32, u32, f32);

fn gradient(start: Point, end: Point, stops: &[Stop]) -> impl Fn(Point) -> Pixel + '_ {
    let [dx, dy] = [end[0] - start[0], end[1] - start[1]];
    let span = dx * dx + dy * dy;
    move |[x, y]| {
        let t = (((x - start[0]) * dx + (y - start[1]) * dy) / span).clamp(0.0, 1.0);
        let pair = stops.windows(2).find(|pair| t <= pair[1].0).expect("gradient ends at 1");
        let [(a, from, aa), (b, to, ab)] = [pair[0], pair[1]];
        let f = (t - a) / (b - a);
        let [from, to] = [Pixel::color(from, 1.0), Pixel::color(to, 1.0)];
        let rgb = Pixel(std::array::from_fn(|i| from.0[i] + (to.0[i] - from.0[i]) * f));
        rgb.opacity(aa + (ab - aa) * f)
    }
}

type Light = (Point, Point, u32, f32);

fn lights(layer: &mut Layer, lights: &[Light]) {
    for &(center, radii, rgb, alpha) in lights {
        layer.fill(Shape::Ellipse { center, radii }, rgb, alpha);
    }
}

struct Theme {
    base: u32,
    lights: &'static [Light],
    flat: [u32; 3],
    phone: &'static [Stop],
    lens: &'static [Stop],
    pool: &'static [Light],
    shadow: (u32, f32),
    spread: f32,
    wide: f32,
    line: f32,
    arc: f32,
    bloom: f32,
    rim_glow: f32,
    rim_line: f32,
    rim_small: f32,
}

#[cfg(test)]
const AURORA: Theme = Theme {
    base: 0x2f6bff,
    lights: &[
        ([40., 60.], [190., 170.], 0x35c8ff, 1.), ([300., -10.], [170., 110.], 0x62e3c4, 0.85),
        ([520., 130.], [170., 190.], 0x5b7cff, 0.9), ([120., 330.], [200., 160.], 0x2757f5, 1.),
        ([60., 520.], [190., 120.], 0x5a48f0, 1.), ([330., 500.], [190., 130.], 0xa564ff, 1.),
        ([520., 480.], [170., 150.], 0xff6fa8, 1.), ([540., 330.], [80., 90.], 0xffb27a, 0.75),
    ],
    flat: [0xa9c9ff, 0x9fb0ff, WHITE],
    phone: &[(0., WHITE, 0.58), (1., WHITE, 0.26)],
    lens: &[(0., 0xd6f3ff, 0.74), (0.5, 0xc5cbff, 0.62), (1., 0xf0bfff, 0.66)],
    pool: &[
        ([130., 380.], [110., 60.], 0xb9b4ff, 0.75), ([240., 420.], [90., 50.], 0xd9b6ff, 0.7),
        ([150., 120.], [90., 40.], 0xd5f2ff, 0.6), ([400., 330.], [60., 70.], 0xffc3df, 0.7),
    ],
    shadow: (0x1b1f8f, 0.42),
    spread: 0.42, wide: 0.34, line: 0.95, arc: 0., bloom: 0.,
    rim_glow: 0.5, rim_line: 0.5, rim_small: 0.3,
};

const NIGHT: Theme = Theme {
    base: 0x0b0e14,
    lights: &[
        ([256., 30.], [260., 60.], 0x2a3340, 0.9), ([256., 520.], [300., 170.], 0x1f56e8, 1.),
        ([70., 540.], [130., 80.], 0x22b8f0, 0.95), ([256., 556.], [130., 60.], 0x63e0be, 0.55),
        ([400., 540.], [130., 90.], 0x9a63ff, 1.), ([510., 500.], [90., 110.], 0xff6fa3, 0.95),
    ],
    flat: [0x5b94ff, 0x86a2e8, WHITE],
    phone: &[(0., 0x6ea6ff, 0.8), (1., 0x2f63f0, 0.85)],
    lens: &[(0., 0xa9cbff, 0.5), (0.5, 0x6e97ff, 0.5), (1., 0x8c7bff, 0.58)],
    pool: &[([150., 390.], [110., 50.], 0xa9c6ff, 0.7), ([330., 410.], [100., 46.], 0xa98bff, 0.65)],
    shadow: (0x000000, 0.5),
    spread: 0.3, wide: 0.24, line: 0.85, arc: 0.85, bloom: 0.5,
    rim_glow: 0.16, rim_line: 0.34, rim_small: 0.42,
};

const SPECTRUM: &[Stop] = &[
    (0., 0xf47697, 0.), (0.14, 0xf47697, 0.75), (0.3, 0xffc578, 1.),
    (0.5, 0x75dcac, 1.), (0.7, 0x6dc5ff, 1.), (0.88, 0xbb9af8, 0.85), (1., 0xbb9af8, 0.),
];
const RIM: &[Stop] = &[(0., WHITE, 0.95), (0.45, WHITE, 0.55), (1., WHITE, 0.72)];
const OVERLAP: &[Stop] = &[(0., WHITE, 1.), (1., 0xf3f1ff, 0.92)];
const CAST: u32 = 0x1b2a9c;

fn arc(layer: &mut Layer, width: f32) {
    let view = layer.view;
    let half = width / 2.0;
    layer.cover(|p| view.band(LENS.distance(p), half, half) * view.coverage(LENS_CENTER[0] - p[0]),
        gradient([0., 106.], [0., 406.], SPECTRUM));
}

fn rims(layer: &mut Layer, shape: Shape, theme: &Theme, weight: f32) {
    layer.blurred_mask(14., Pixel::color(WHITE, theme.spread), |view, p| view.band(shape.distance(p), 18., 18.));
    layer.stroke(shape, 20. * weight, WHITE, theme.wide);
    let paint = gradient([150., 90.], [330., 420.], RIM);
    let view = layer.view;
    layer.cover(|p| view.band(shape.distance(p), 4. * weight, 4. * weight), |p| paint(p).opacity(theme.line));
}

fn glass(mark: &mut Layer, theme: &Theme, weight: f32) {
    mark.blurred_mask(14., Pixel::color(theme.shadow.0, theme.shadow.1), |view, [x, y]| {
        view.coverage(PHONE.distance([x, y - 16.]).min(LENS.distance([x, y - 16.])))
    });
    if theme.bloom > 0. { mark.blurred(14., theme.bloom, |l| arc(l, 30.)); }
    mark.paint(|p| PHONE.distance(p), gradient([110., 106.], [220., 406.], theme.phone));

    let mut phone = Layer::new(mark.view);
    rims(&mut phone, PHONE, theme, weight);
    phone.blurred_mask(14., Pixel::color(CAST, 0.42), |view, [x, y]| view.coverage(LENS.distance([x + 6., y - 5.])));
    phone.clip(|p| PHONE.distance(p));
    mark.over(phone);
    mark.paint(|p| LENS.distance(p), gradient([280., 112.], [380., 400.], theme.lens));

    let mut lens = Layer::new(mark.view);
    lens.blurred_mask(6., Pixel::color(CAST, 0.42 * 0.7), |view, [x, y]| view.coverage(PHONE.distance([x - 5., y - 6.])));
    lens.paint(|p| PHONE.distance(p), gradient([130., 110.], [262., 406.], OVERLAP));
    let view = lens.view;
    lens.cover(|p| view.band(PHONE.distance(p), 3.5 * weight, 0.), |_| Pixel::color(WHITE, 0.5));
    lens.blurred(34., 1., |l| lights(l, theme.pool));
    if theme.arc > 0. { lens.blurred(6., theme.arc * 0.8, |l| arc(l, 34. * weight)); }
    rims(&mut lens, LENS, theme, weight);
    lens.clip(|p| LENS.distance(p));
    mark.over(lens);
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum TileStyle {
    Rounded,
    /// The system rounds the corners itself.
    FullBleed,
    /// Android may crop to a centred circle with a radius of 40 % of the side: the mark stays inside.
    Maskable,
    Menu,
}

fn field(view: View, theme: &Theme) -> Layer {
    let mut field = Layer::new(view);
    field.pixels.fill(Pixel::color(theme.base, 1.));
    field.blurred(60., 1., |l| lights(l, theme.lights));
    field
}

fn tile(view: View, theme: &Theme, style: TileStyle) -> Layer {
    let size = 512.0 / view.step;
    let full = style == TileStyle::FullBleed || style == TileStyle::Maskable;
    let small = size <= 24.0 || style == TileStyle::Menu;
    let mid = size <= 48.0;
    let weight = if mid { 1.7 } else { 1.0 };
    let mut field = field(view, theme);
    if !full { field.clip(|p| TILE.distance(p)); }

    let scale = if style == TileStyle::Maskable { 0.9 } else if small { 1.36 } else if mid { 1.3 } else { 1.22 };
    let mut mark = Layer::new(view.zoom(scale));
    if small {
        let [phone, lens, overlap] = theme.flat.map(|color| Pixel::color(color, 1.).0);
        let view = mark.view;
        for (pixel, p) in mark.pixels.iter_mut().zip(view.samples()) {
            // A convex edge covers a little less than its tangent line. Blend the three
            // regions together so the lens and overlap share their antialiased boundary.
            let coverage = |distance| view.coverage(distance + view.step / 20.);
            let a = coverage(PHONE.distance(p));
            let b = coverage(LENS.distance(p));
            let both = a.min(b);
            *pixel = Pixel(std::array::from_fn(|i| phone[i] * (a - both) + lens[i] * (b - both) + overlap[i] * both));
        }
    } else {
        glass(&mut mark, theme, weight);
    }
    field.over(mark);

    if !full {
        let mut edge = Layer::new(view);
        if small {
            edge.stroke(TILE, 26., WHITE, theme.rim_small);
        } else {
            edge.blurred_mask(14., Pixel::color(WHITE, theme.rim_glow), |view, p| view.band(TILE.distance(p), 23., 23.));
            let half = 6.5 * weight;
            edge.blurred_mask(2., Pixel::color(WHITE, theme.rim_line), |view, p| view.band(TILE.distance(p), half, half));
        }
        edge.clip(|p| TILE.distance(p));
        field.over(edge);
    }
    field
}

#[cfg(any(windows, test))]
fn segment([x, y]: Point, [ax, ay]: Point, [bx, by]: Point) -> f32 {
    let [dx, dy] = [bx - ax, by - ay];
    let t = (((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)).clamp(0., 1.);
    length(x - ax - dx * t, y - ay - dy * t)
}

#[cfg(any(windows, test))]
fn prompt(layer: &mut Layer, [start, bend, end, left, right]: [Point; 5], radius: f32) {
    layer.paint(|p| segment(p, start, bend).min(segment(p, bend, end)).min(segment(p, left, right)) - radius,
        |_| Pixel::color(WHITE, 1.));
}

#[cfg(any(windows, test))]
fn terminal_tile(view: View, theme: &Theme) -> Layer {
    let mut layer = tile(view, theme, TileStyle::Rounded);
    layer.fill(Shape::Rect { center: [406., 406.], half: [106.; 2], radius: 56. }, WHITE, 1.);
    layer.fill(Shape::Rect { center: [406., 406.], half: [92.; 2], radius: 44. }, 0x161b22, 1.);
    prompt(&mut layer, [[356., 368.], [396., 406.], [356., 444.], [414., 446.], [454., 446.]], 11.);
    layer
}

#[cfg_attr(not(windows), allow(dead_code))]
pub fn host_rgba(size: u32) -> Vec<u8> { tile(View::new(size), &NIGHT, TileStyle::Rounded).bytes() }

#[allow(dead_code)] // Used by the iconset example.
pub fn mac_rgba(size: u32) -> Vec<u8> { tile(View::new(size).zoom(824. / 1024.), &NIGHT, TileStyle::Rounded).bytes() }

#[cfg(windows)]
pub fn terminal_rgba(size: u32) -> Vec<u8> { terminal_tile(View::new(size), &NIGHT).bytes() }

#[cfg(windows)]
pub fn menu_rgba(size: u32, tile_size: f32, center_y: f32) -> [Vec<u8>; 2] {
    let view = View::centered(size, tile_size, center_y);
    let mut terminal = Layer::new(view);
    terminal.fill(TILE, 0x171c24, 1.);
    let square = Shape::Rect { center: [256.; 2], half: [256.; 2], radius: 0. };
    terminal.stroke(TILE, 44., 0x66717f, 1.);
    prompt(&mut terminal, [[140., 150.], [252., 256.], [140., 362.], [276., 370.], [388., 370.]], 28.);
    terminal.clip(|p| square.distance(p));
    // DPI changes the sample count. The menu keeps its flat artwork at every scale.
    [tile(view, &NIGHT, TileStyle::Menu).bytes(), terminal.bytes()]
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TrayBadge { Controlled, Attention }

#[cfg(any(windows, test))]
pub fn tray_rgba(size: u32, badge: Option<TrayBadge>) -> Vec<u8> {
    let mut layer = tile(View::new(size), &NIGHT, TileStyle::Rounded);
    if let Some(badge) = badge {
        let center = [404.; 2];
        layer.clip(|p| -Shape::Circle { center, radius: 154. }.distance(p));
        let color = match badge { TrayBadge::Controlled => 0x3b82f6, TrayBadge::Attention => 0xd98a1c };
        layer.fill(Shape::Circle { center, radius: 108. }, color, 1.);
    }
    layer.bytes()
}

#[cfg(any(target_os = "macos", test))]
pub fn template_rgba(size: u32, badge: Option<TrayBadge>) -> Vec<u8> {
    // The unbadged mark is 320 units across in a square menu bar slot.
    template(View::new(size).zoom(0.9 * 512. / 320.), badge).bytes()
}

#[cfg(any(target_os = "macos", test))]
fn template(view: View, badge: Option<TrayBadge>) -> Layer {
    let mut layer = Layer::new(view);
    let view = layer.view;
    layer.cover(|p| {
        let phone = view.coverage(PHONE.distance(p));
        let lens = LENS.distance(p);
        let left = view.coverage(12. - lens);
        let overlap = view.coverage(lens + 12.);
        let ring = view.band(lens, 30., 0.);
        // Where the overlap and ring meet, they cover complementary parts of the pixel.
        phone * (left + overlap) + (1. - phone) * ring
    }, |_| Pixel::color(WHITE, 1.));
    if let Some(badge) = badge {
        let center = [352.; 2];
        layer.clip(|p| -Shape::Circle { center, radius: 104. }.distance(p));
        layer.paint(|p| {
            let d = Shape::Circle { center, radius: 70. }.distance(p);
            match badge { TrayBadge::Controlled => d - 2., TrayBadge::Attention => d.max(-d - 34.) }
        }, |_| Pixel::color(WHITE, 1.));
    }
    layer
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The Android app's icon at 108 dp: its ground, its mark and the mark for themed icons.
    /// Launchers show the middle 72 dp, cropped to a shape that never cuts into the middle 66.
    fn android_layers(size: u32) -> [Layer; 3] {
        let view = View::new(size).zoom(72. / 108.);
        let mark = view.zoom(1.12);
        let mut glazed = Layer::new(mark);
        glass(&mut glazed, &NIGHT, 1.);
        [field(view, &NIGHT), glazed, template(mark, None)]
    }

    fn pixel(pixels: &[u8], size: usize, x: usize, y: usize) -> [u8; 4] {
        let i = (y * size + x) * 4;
        pixels[i..i + 4].try_into().unwrap()
    }

    #[test]
    fn a_small_tile_keeps_three_distinct_regions() {
        for theme in [&NIGHT, &AURORA] {
            let pixels = tile(View::new(16), theme, TileStyle::Rounded).bytes();
            for rgb in theme.flat {
                assert!(pixels.chunks_exact(4).any(|p| p == Pixel::color(rgb, 1.).bytes()));
            }
        }
    }

    #[test]
    fn the_template_uses_solid_shapes_and_gaps_with_antialiased_edges() {
        let size = 128;
        for badge in [None, Some(TrayBadge::Controlled), Some(TrayBadge::Attention)] {
            let pixels = template_rgba(size as u32, badge);
            let mut solid = 0;
            for y in 0..size {
                for x in 0..size {
                    let [r, g, b, a] = pixel(&pixels, size, x, y);
                    if a == 0 { continue; }
                    assert_eq!([r, g, b], [255; 3]);
                    if a == 255 { solid += 1; continue; }
                    // A taper may narrow to less than one pixel before the gap opens again.
                    let alphas = (y.saturating_sub(2)..=(y + 2).min(size - 1)).flat_map(|ny|
                        (x.saturating_sub(2)..=(x + 2).min(size - 1)).map(move |nx| (nx, ny)));
                    assert!(alphas.into_iter().any(|(nx, ny)| pixel(&pixels, size, nx, ny)[3] == 0));
                }
            }
            assert!(solid > size * size / 3);
        }
    }

    #[test]
    fn badges_cut_out_the_tile_and_distinguish_control_from_attention() {
        for size in [16, 20, 24, 32] {
            let plain = tray_rgba(size as u32, None);
            for (badge, color) in [(TrayBadge::Controlled, 0x3b82f6), (TrayBadge::Attention, 0xd98a1c)] {
                let badged = tray_rgba(size as u32, Some(badge));
                assert_eq!(pixel(&badged, size, size * 4 / 5, size * 4 / 5), Pixel::color(color, 1.).bytes());
                assert!(pixel(&plain, size, size * 4 / 5, size * 17 / 32)[3] > 0);
                assert_eq!(pixel(&badged, size, size * 4 / 5, size * 17 / 32), [0; 4]);
                assert_eq!(pixel(&badged, size, size / 4, size / 4), pixel(&plain, size, size / 4, size / 4));
            }
        }
        let center = |badge| pixel(&template_rgba(36, Some(badge)), 36, 27, 27);
        assert_eq!(center(TrayBadge::Controlled), [255; 4]);
        assert_eq!(center(TrayBadge::Attention), [0; 4]);
    }

    #[test]
    fn the_android_mark_stays_where_no_launcher_crops_it() {
        let size = 108;
        let [_, _, mark] = android_layers(size as u32);
        let pixels = mark.bytes();
        for y in 0..size {
            for x in 0..size {
                let from_center = length(x as f32 + 0.5 - 54., y as f32 + 0.5 - 54.);
                assert!(from_center <= 33.5 || pixel(&pixels, size, x, y)[3] == 0, "{x},{y}");
            }
        }
    }

    /// Run with DESKWAY_WRITE_ICONS=1 to regenerate the browser's and the Android app's icons and the README logo.
    #[test]
    fn the_pngs_are_these_drawings() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
        let write = std::env::var_os("DESKWAY_WRITE_ICONS").is_some();
        // Four pixels to a dp, Android's finest density.
        let [ground, mark, themed] = android_layers(432);
        let status = template(View::new(96).zoom(0.9 * 512. / 320.), None);
        for (name, size, layer) in [
            ("web/static/icons/icon-192.png", 192, tile(View::new(192), &AURORA, TileStyle::Rounded)),
            ("web/static/icons/icon-512.png", 512, tile(View::new(512), &AURORA, TileStyle::Rounded)),
            ("web/static/icons/maskable-512.png", 512, tile(View::new(512), &AURORA, TileStyle::Maskable)),
            ("web/static/icons/apple-touch-icon.png", 180, tile(View::new(180), &AURORA, TileStyle::FullBleed)),
            ("web/static/icons/terminal-192.png", 192, terminal_tile(View::new(192), &AURORA)),
            ("docs/images/logo.png", 256, tile(View::new(256), &AURORA, TileStyle::Rounded)),
            ("android/app/src/main/res/drawable-xxxhdpi/ic_launcher_ground.png", 432, ground),
            ("android/app/src/main/res/drawable-xxxhdpi/ic_launcher_mark.png", 432, mark),
            ("android/app/src/main/res/drawable-xxxhdpi/ic_launcher_themed.png", 432, themed),
            ("android/app/src/main/res/drawable-xxxhdpi/ic_status.png", 96, status),
        ] {
            let mut bytes = Vec::new();
            let mut encoder = png::Encoder::new(&mut bytes, size, size);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(png::BitDepth::Eight);
            encoder.write_header().unwrap().write_image_data(&layer.bytes()).unwrap();
            let path = root.join(name);
            if write { std::fs::write(&path, &bytes).unwrap(); }
            assert!(std::fs::read(&path).unwrap() == bytes, "{name} differs. Run with DESKWAY_WRITE_ICONS=1.");
        }
    }
}
