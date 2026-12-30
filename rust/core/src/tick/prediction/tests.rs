use super::*;
use crate::physics::{BodyParams, KIND_ACTOR, KIND_STATIC, SHAPE_BOX, SHAPE_CIRCLE};
use crate::tick::drive::DASH_SPEED;
use crate::tick::inventory::TOOL_SLOT;

/// What walking right covers in a tick at 180 units a second.
const STRIDE: f64 = 9.0;

fn spec(kind: u32, at: Point, shape: u32, dimensions: [f64; 2]) -> BodySpec {
    BodySpec {
        params: BodyParams {
            kind,
            map_geometry: false,
            pose: [at[0], at[1], 0.0, 0.0, 0.0, 0.0],
            material: [1.0, 0.0, 0.0],
            damping: [None, None],
            groups: if kind == KIND_ACTOR {
                0x0002_0007
            } else {
                0x0021_000f
            },
        },
        shape,
        dimensions,
        vertices: Vec::new(),
        speed_limit: 600.0,
        tip_radius: 0.0,
    }
}

fn wall(x: f64) -> BodySpec {
    spec(KIND_STATIC, [x, 0.0], SHAPE_BOX, [10.0, 200.0])
}

fn on(walls: Vec<BodySpec>, gates: Vec<BodySpec>) -> Prediction {
    Prediction::new(PredictionMap {
        walls,
        gates,
        surfaces: Vec::new(),
        impacts: None,
    })
}

/// A frame with the player walking right at full speed, so a prediction covers a whole stride a tick.
fn frame(tick: Tick, spent: Option<u64>, x: f64) -> PredictionFrame {
    let mut own = spec(KIND_ACTOR, [x, 0.0], SHAPE_CIRCLE, [11.0, 0.0]);
    own.params.pose[3] = 180.0;
    PredictionFrame {
        tick,
        spent,
        kind: ActorKind::Contestant,
        at: [x, 0.0],
        body: Some(PredictionBody {
            id: 1,
            generation: 1,
            placed: false,
            spec: own,
        }),
        tethered: false,
        hunter: None,
        frost: None,
        launch_until: None,
        tuning: MotorTuning {
            base_speed: [180.0, 160.0],
            boost: [1.45, 1.5],
            stun: 0.35,
            sneak: 0.55,
            acceleration: 3600.0,
            braking: 3600.0,
        },
        boost: 0,
        stun: 0,
        dash: None,
        fling: None,
        dash_ready_at: None,
        selected: 0,
        closed_gates: Vec::new(),
        others: Vec::new(),
    }
}

/// Input `seq`, for the tick of the same number, walking right.
fn walk(seq: u64) -> PredictionInput {
    PredictionInput {
        seq,
        tick: seq as Tick,
        movement: [1.0, 0.0],
        aim: 0.0,
        sneak: false,
        skill: false,
        ultimate: false,
        attack: false,
        slot: None,
        drop: None,
    }
}

fn close(a: f64, b: f64) {
    assert!((a - b).abs() < 1e-6, "{a} is not {b}");
}

#[test]
fn missed_frames_keep_every_input_the_server_still_holds() {
    let mut p = on(vec![], vec![]);
    p.correct(frame(1, Some(1), 0.0));
    for seq in 2..=5 {
        p.input(walk(seq));
    }
    // Frames 2 and 3 never came. Tick 4 is where it was predicted, so nothing moves.
    let now = p.correct(frame(4, Some(4), 3.0 * STRIDE)).unwrap();
    close(now.at[0], 4.0 * STRIDE);
    assert_eq!((now.tick, now.replayed), (5, 1));
    assert!(now.correction.is_none_or(|c| c.by[0].abs() < 1e-6));
}

#[test]
fn a_lost_input_and_an_outside_push_are_told_apart() {
    let start = || {
        let mut p = on(vec![], vec![]);
        p.correct(frame(1, Some(1), 0.0));
        p.input(walk(2));
        p.input(walk(3));
        p
    };
    // The server repeated input 1 for tick 2: input 2 was late.
    let late = start().correct(frame(2, Some(1), 0.0)).unwrap();
    let late = late.correction.unwrap();
    assert_eq!(late.cause, CorrectionCause::Input);
    close(late.by[0], -STRIDE);
    // It spent input 2 and the player still ended elsewhere.
    let mut pushed = frame(2, Some(2), STRIDE);
    pushed.at[1] = 7.0;
    pushed.body.as_mut().unwrap().spec.params.pose[1] = 7.0;
    let pushed = start().correct(pushed).unwrap().correction.unwrap();
    assert_eq!(pushed.cause, CorrectionCause::World);
    close(pushed.by[1], 7.0);
}

#[test]
fn a_new_life_or_a_placement_is_a_placement_however_near() {
    for change in [(|b| b.generation = 2) as fn(&mut PredictionBody), |b| {
        b.placed = true
    }] {
        let mut p = on(vec![], vec![]);
        p.correct(frame(1, None, 0.0));
        let mut next = frame(2, None, 0.0);
        change(next.body.as_mut().unwrap());
        let cause = p.correct(next).unwrap().correction.unwrap().cause;
        assert_eq!(cause, CorrectionCause::Placed);
    }
}

#[test]
fn a_tether_follows_the_server_and_prediction_resumes_with_inputs_sent_meanwhile() {
    let mut p = on(vec![], vec![]);
    p.correct(frame(1, Some(1), 0.0));
    p.input(walk(2));
    p.input(walk(3));
    let pulled = |tick, spent, x| PredictionFrame {
        tethered: true,
        ..frame(tick, spent, x)
    };
    let caught = p.correct(pulled(2, Some(2), 50.0)).unwrap();
    assert_eq!(caught.hold, Some(PredictionHold::Tethered));
    assert_eq!(caught.correction.unwrap().cause, CorrectionCause::Handover);
    // Being drawn along is the server's motion, not an error in ours.
    p.input(walk(4));
    let drawn = p.correct(pulled(3, Some(3), 70.0)).unwrap();
    assert_eq!((drawn.at[0], drawn.correction), (70.0, None));
    p.input(walk(5));
    let free = p.correct(frame(4, Some(4), 90.0)).unwrap();
    assert_eq!((free.hold, free.tick), (None, 5));
    close(free.at[0], 90.0 + STRIDE);
}

#[test]
fn lost_authority_stops_the_player_at_the_horizon_without_a_step_back() {
    let mut p = on(vec![], vec![]);
    p.correct(frame(1, Some(1), 0.0));
    let mut last = 0.0;
    for seq in 2..=40 {
        let now = p.input(walk(seq)).unwrap();
        assert!(now.at[0] >= last);
        last = now.at[0];
        assert!(now.tick <= 1 + PREDICTION_HORIZON);
    }
    close(last, f64::from(PREDICTION_HORIZON) * STRIDE);
    // The server is back, and still holds the inputs after its tick.
    let now = p.correct(frame(38, Some(38), 300.0)).unwrap();
    assert_eq!((now.tick, now.replayed), (40, 2));
    assert_eq!(now.correction.unwrap().cause, CorrectionCause::Handover);
}

#[test]
fn a_dash_starts_on_its_press_and_runs_as_long_as_the_servers() {
    let ready = |tick, spent, x| PredictionFrame {
        dash_ready_at: Some(1),
        ..frame(tick, spent, x)
    };
    let mut p = on(vec![], vec![]);
    p.correct(ready(1, Some(1), 0.0));
    let step = DASH_SPEED / 20.0;
    let press = PredictionInput {
        skill: true,
        ..walk(2)
    };
    assert!(p.input(press).unwrap().at[0] > 0.9 * step);
    for seq in 3..=5 {
        p.input(walk(seq));
    }
    let end = p.input(walk(6)).unwrap().at[0];
    assert!(
        end > 4.0 * step && end < 5.0 * step,
        "four ticks of dash: {end}"
    );
    // Halfway through, the server's record carries it on; the aim is the press's.
    let mut half = on(vec![], vec![]);
    let mut under_way = frame(3, Some(3), 0.0);
    under_way.dash = Some(PredictionDash { until: 6, aim: 0.0 });
    under_way.body.as_mut().unwrap().spec.params.pose[3] = DASH_SPEED;
    half.correct(under_way);
    half.input(walk(4));
    close(half.input(walk(5)).unwrap().at[0], 2.0 * step);
    // The tick after it brakes.
    assert!(half.input(walk(6)).unwrap().at[0] < 2.9 * step);
    // Without the tool, stunned, or on cooldown, a press only walks.
    for refuse in [
        (|f| f.dash_ready_at = None) as fn(&mut PredictionFrame),
        |f| f.stun = 9,
        |f| f.dash_ready_at = Some(3),
    ] {
        let (mut p, mut first) = (on(vec![], vec![]), ready(1, Some(1), 0.0));
        refuse(&mut first);
        p.correct(first);
        assert!(p.input(press).unwrap().at[0] <= STRIDE + 1e-6);
    }
}

#[test]
fn walls_closed_gates_and_other_bodies_stop_the_player() {
    let stopped = |p: &mut Prediction, first: PredictionFrame| {
        p.correct(first);
        (2..=12).fold(0.0, |_, seq| p.input(walk(seq)).unwrap().at[0])
    };
    let closed = PredictionFrame {
        closed_gates: vec![0],
        ..frame(1, Some(1), 0.0)
    };
    let beside = PredictionFrame {
        others: vec![wall(60.0)],
        ..frame(1, Some(1), 0.0)
    };
    let open = || frame(1, Some(1), 0.0);
    close(
        stopped(&mut on(vec![], vec![wall(60.0)]), open()),
        11.0 * STRIDE,
    );
    for x in [
        stopped(&mut on(vec![wall(60.0)], vec![]), open()),
        stopped(&mut on(vec![], vec![wall(60.0)]), closed),
        stopped(&mut on(vec![], vec![]), beside),
    ] {
        assert!((x - 39.0).abs() < 0.5, "stopped at {x}");
    }
}

#[test]
fn a_stamp_stepping_back_supersedes_and_a_missing_one_repeats_the_last() {
    let mut p = on(vec![], vec![]);
    p.correct(frame(1, Some(1), 0.0));
    p.input(walk(2));
    // No input for tick 3.
    let gap = p.input(PredictionInput { tick: 4, ..walk(3) });
    close(gap.unwrap().at[0], 3.0 * STRIDE);
    let back = p.input(PredictionInput {
        tick: 3,
        movement: [0.0, 0.0],
        ..walk(4)
    });
    let back = back.unwrap();
    assert_eq!(back.tick, 3);
    assert!(back.at[0] < 2.0 * STRIDE);
    // A sequence already sent, and a stamp the server has passed, change nothing.
    assert_eq!(p.input(walk(4)).unwrap().at, back.at);
    let past = PredictionInput { tick: 1, ..walk(9) };
    assert_eq!(p.input(past).unwrap().at, back.at);
}

#[test]
fn a_press_dashes_unless_its_drop_takes_the_tool() {
    let (tool, gun) = (TOOL_SLOT as u8, 0);
    // The slot selected in the frame, by an input sent since, and the drop pressed with the tool.
    for (selected, chosen, drop, dashes) in [
        (gun, None, DropSlot::Selected, true),
        (tool, None, DropSlot::Selected, false),
        (gun, Some(tool), DropSlot::Selected, false),
        (tool, Some(gun), DropSlot::Selected, true),
        (tool, None, DropSlot::Slot(gun), true),
        (gun, None, DropSlot::Slot(tool), false),
    ] {
        let mut p = on(vec![], vec![]);
        p.correct(PredictionFrame {
            dash_ready_at: Some(1),
            selected,
            ..frame(1, Some(1), 0.0)
        });
        p.input(PredictionInput {
            slot: chosen,
            ..walk(2)
        });
        let press = PredictionInput {
            skill: true,
            drop: Some(drop),
            ..walk(3)
        };
        let far = |at: f64| at > 2.0 * STRIDE + 1e-6;
        let case = (selected, chosen, drop);
        assert_eq!(far(p.input(press).unwrap().at[0]), dashes, "{case:?}");
        // Once dropped, the tool is not there for a later press.
        let again = PredictionInput {
            skill: true,
            ..walk(4)
        };
        let before = p.walker.unwrap().at[0];
        let step = p.input(again).unwrap().at[0] - before;
        assert_eq!(step > STRIDE + 1e-6, dashes, "{case:?} pressed again");
    }
}
