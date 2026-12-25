//! Port of Processing's noise() (PApplet.noise): the same 4-octave value
//! noise with cosine easing, so the fins wobble the way they do in Java.
//! Only the random table differs (Java seeds it from java.util.Random).

use crate::rng::Rng;

const PERLIN_YWRAPB: i32 = 4;
const PERLIN_YWRAP: i32 = 1 << PERLIN_YWRAPB;
const PERLIN_ZWRAPB: i32 = 8;
const PERLIN_ZWRAP: i32 = 1 << PERLIN_ZWRAPB;
const PERLIN_SIZE: i32 = 4095;
const SINCOS_LENGTH: i32 = 720; // Processing: 360 / 0.5

pub struct Noise {
    perlin: Vec<f32>,
    cos_table: Vec<f32>,
    octaves: i32,
    amp_falloff: f32,
}

impl Noise {
    pub fn new(rng: &mut Rng) -> Self {
        let perlin = (0..=PERLIN_SIZE).map(|_| rng.next_f32()).collect();
        let cos_table = (0..SINCOS_LENGTH)
            .map(|i| ((i as f32) * std::f32::consts::PI / 180.0 * 0.5).cos())
            .collect();
        Noise {
            perlin,
            cos_table,
            octaves: 4,
            amp_falloff: 0.5,
        }
    }

    fn fsc(&self, i: f32) -> f32 {
        let pi = SINCOS_LENGTH >> 1;
        let idx = ((i * pi as f32) as i32).rem_euclid(SINCOS_LENGTH) as usize;
        0.5 * (1.0 - self.cos_table[idx])
    }

    fn p(&self, i: i32) -> f32 {
        self.perlin[(i & PERLIN_SIZE) as usize]
    }

    pub fn noise2(&self, x: f32, y: f32) -> f32 {
        self.noise3(x, y, 0.0)
    }

    pub fn noise3(&self, x: f32, y: f32, z: f32) -> f32 {
        let (x, y, z) = (x.abs(), y.abs(), z.abs());
        let (mut xi, mut yi, mut zi) = (x as i32, y as i32, z as i32);
        let (mut xf, mut yf, mut zf) = (x - xi as f32, y - yi as f32, z - zi as f32);
        let mut r = 0.0;
        let mut ampl = 0.5;
        for _ in 0..self.octaves {
            let mut of = xi
                .wrapping_add(yi << PERLIN_YWRAPB)
                .wrapping_add(zi << PERLIN_ZWRAPB);
            let rxf = self.fsc(xf);
            let ryf = self.fsc(yf);
            let mut n1 = self.p(of);
            n1 += rxf * (self.p(of + 1) - n1);
            let mut n2 = self.p(of + PERLIN_YWRAP);
            n2 += rxf * (self.p(of + PERLIN_YWRAP + 1) - n2);
            n1 += ryf * (n2 - n1);
            of += PERLIN_ZWRAP;
            n2 = self.p(of);
            n2 += rxf * (self.p(of + 1) - n2);
            let mut n3 = self.p(of + PERLIN_YWRAP);
            n3 += rxf * (self.p(of + PERLIN_YWRAP + 1) - n3);
            n2 += ryf * (n3 - n2);
            n1 += self.fsc(zf) * (n2 - n1);
            r += n1 * ampl;
            ampl *= self.amp_falloff;
            xi <<= 1;
            xf *= 2.0;
            yi <<= 1;
            yf *= 2.0;
            zi <<= 1;
            zf *= 2.0;
            if xf >= 1.0 {
                xi += 1;
                xf -= 1.0;
            }
            if yf >= 1.0 {
                yi += 1;
                yf -= 1.0;
            }
            if zf >= 1.0 {
                zi += 1;
                zf -= 1.0;
            }
        }
        r
    }
}
