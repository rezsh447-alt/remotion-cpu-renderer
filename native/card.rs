//! The lists of core/gl.mjs on a graphics card.
use crate::Fault;
pub struct Card {}
pub fn find(_: &[String]) -> Result<String, String> {
    Err("not yet".into())
}
impl Card {
    pub fn new() -> Result<Card, String> {
        Err("not yet".into())
    }
    pub fn run(&mut self, _: &[i32], _: &[&[u8]]) -> Fault {
        Ok(())
    }
    pub fn show(&mut self, _: i32, _: &mut [u8]) -> Fault {
        Ok(())
    }
    pub fn pixels(&mut self, _: [usize; 4], _: u32, _: u32, _: usize, _: &mut [u8]) -> Fault {
        Ok(())
    }
    pub fn peek(&mut self, _: i32, _: usize, _: &mut [u8]) -> Fault {
        Ok(())
    }
}
