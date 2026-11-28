//! Temporary phase-3 records while JavaScript owns match state (27, D1).
//! Item absence bits distinguish missing properties from explicit NaN values.
pub const ABSENT_INSTANCE: u32 = 4;
pub const ABSENT_LINEAGE: u32 = 8;
pub const ABSENT_QUALITY: u32 = 16;
#[derive(Clone, Debug)]
pub struct Item {
    pub kind: f64,
    pub weapon: f64,
    pub ammo: f64,
    pub count: f64,
    pub charge: f64,
    pub instance: f64,
    pub lineage: f64,
    pub quality: f64,
    pub token: f64,
    pub absent: u32,
}
impl Item {
    pub fn read(row: &[f64]) -> Self {
        Self {
            kind: row[0],
            weapon: row[1],
            ammo: row[2],
            count: row[3],
            charge: row[4],
            instance: row[5],
            lineage: row[6],
            quality: row[7],
            token: row[8],
            absent: row[9] as u32,
        }
    }
    pub fn row(&self) -> [f64; 10] {
        [
            self.kind,
            self.weapon,
            self.ammo,
            self.count,
            self.charge,
            self.instance,
            self.lineage,
            self.quality,
            self.token,
            f64::from(self.absent),
        ]
    }
    pub fn missing(&self, bit: u32) -> bool {
        self.absent & bit != 0
    }
}
pub const MAX_SAFE: f64 = 9007199254740991.0;
pub fn safe(n: f64) -> bool {
    n.is_finite() && n.fract() == 0.0 && n.abs() <= MAX_SAFE
}
