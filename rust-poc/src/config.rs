//! The parts of Config.pde the Original scene reads and writes, with the
//! Java defaults.

pub struct Config {
    pub dash_line_speed: f32,
    pub dash_line_speed_limit: f32,
    pub dash_line_speed_increasing: bool,
    pub can_change_plasma_flow: bool,
    pub plasma_incrementing: bool,
    pub plasma_size: i32,
    pub plasma_seed: i32,
    pub draw_plasma: bool,
    pub draw_polar_plasma: bool,
    pub draw_tunnel: bool,
    pub tunnel_zoom_increment: i32,
    pub handy_renderer_position: usize,
    pub appear_hand_drawn: bool,
    pub draw_diamonds: bool,
    pub draw_fins: bool,
    pub draw_waveform: bool,
    pub fin_redness_angry: bool,
    pub animated: bool,
    pub fins: f32,
    pub fin_redness: i32,
    pub can_change_fin_direction: bool,
    pub fin_rotation_clockwise: bool,
    pub bezier_y_offset: f32,
    pub max_bezier_y_offset: f32,
    pub min_bezier_y_offset: f32,
    pub wave_multiplier: f32,
    pub diamond_distance_from_center: f32,
    pub diamond_right_edge_x: f32,
    pub diamond_left_edge_x: f32,
    pub diamond_right_edge_y: f32,
    pub diamond_left_edge_y: f32,
    pub max_diamond_distance: f32,
    pub min_diamond_distance: f32,
    pub diamond_width_offset: f32,
    pub diamond_height_offset: f32,
    pub increment_diamond_distance: bool,
    pub draw_inner_diamonds: bool,
    pub current_blend_mode_index: usize,
    pub background_enabled: bool,
    pub rainbow_fins: bool,
    pub global_redness: f32,
    pub last_fin_check: u64,
    pub last_plasma_check: u64,
    pub logical_frame_count: i32,
    pub show_code: bool,
    pub song_name: String,
    pub song_path: String,
    pub using_controller: bool,
}

pub const BLEND_MODE_NAMES: [&str; 8] = [
    "BLEND",
    "ADD",
    "SUBTRACT",
    "EXCLUSION",
    "DIFFERENCE",
    "MULTIPLY",
    "SCREEN",
    "REPLACE",
];

pub const HANDY_RENDERERS_COUNT: usize = 3;

impl Default for Config {
    fn default() -> Self {
        Config {
            dash_line_speed: 0.5,
            dash_line_speed_limit: 69.0,
            dash_line_speed_increasing: true,
            can_change_plasma_flow: false,
            plasma_incrementing: true,
            plasma_size: 128,
            plasma_seed: 0,
            draw_plasma: false,
            draw_polar_plasma: false,
            draw_tunnel: false,
            tunnel_zoom_increment: 400,
            handy_renderer_position: 0,
            appear_hand_drawn: true,
            draw_diamonds: true,
            draw_fins: true,
            draw_waveform: true,
            fin_redness_angry: true,
            animated: true,
            fins: 8.0,
            fin_redness: 1,
            can_change_fin_direction: true,
            fin_rotation_clockwise: false,
            bezier_y_offset: -50.0,
            max_bezier_y_offset: 40.0,
            min_bezier_y_offset: -140.0,
            wave_multiplier: 50.0,
            diamond_distance_from_center: 0.0,
            diamond_right_edge_x: 0.0,
            diamond_left_edge_x: 0.0,
            diamond_right_edge_y: 0.0,
            diamond_left_edge_y: 0.0,
            max_diamond_distance: 0.0,
            min_diamond_distance: 0.0,
            diamond_width_offset: 0.0,
            diamond_height_offset: 0.0,
            increment_diamond_distance: true,
            draw_inner_diamonds: false,
            current_blend_mode_index: 0,
            background_enabled: true,
            rainbow_fins: false,
            global_redness: 0.0,
            last_fin_check: 0,
            last_plasma_check: 0,
            logical_frame_count: 0,
            show_code: false,
            song_name: String::new(),
            song_path: String::new(),
            using_controller: false,
        }
    }
}

impl Config {
    /// Global changeBlendMode(). In the Java app this only cycles the name:
    /// it sets the main window's blend mode, and the scene picture is then
    /// copied onto the window with REPLACE, so the picture never changes.
    pub fn change_blend_mode(&mut self) {
        self.current_blend_mode_index =
            (self.current_blend_mode_index + 1) % BLEND_MODE_NAMES.len();
    }

    pub fn change_fin_rotation(&mut self) {
        self.fin_rotation_clockwise = !self.fin_rotation_clockwise;
        self.can_change_fin_direction = false;
    }

    /// enableOneBackgroundAndDisableOthers()
    pub fn only_background(&mut self, which: &str) {
        self.draw_tunnel = which == "tunnel";
        self.draw_plasma = which == "plasma";
        self.draw_polar_plasma = which == "polar_plasma";
    }
}
