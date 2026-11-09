from simtj_demand.vtypes import write_vtypes


def test_write_vtypes_exact_bytes_for_two_classes() -> None:
    assert write_vtypes(["truck", "passenger"]) == (
        b'<?xml version="1.0" encoding="UTF-8"?>\n'
        b"<additional>\n"
        b'    <vType id="passenger" vClass="passenger" length="5.0" maxSpeed="55.56"'
        b' accel="2.6" decel="4.5" sigma="0.5"/>\n'
        b'    <vType id="truck" vClass="truck" length="7.1" maxSpeed="36.11"'
        b' accel="1.3" decel="4.0" sigma="0.5"/>\n'
        b"</additional>\n"
    )


def test_write_vtypes_never_emits_bus() -> None:
    assert b"bus" not in write_vtypes(["coach", "bicycle"])
