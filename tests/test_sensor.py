import unittest
from unittest.mock import patch
from deck import holon_sensor as sensor


class LivingSensors(unittest.TestCase):
    def test_only_selected_scalar_from_device(self):
        rows = [b"invalid", b'{"temperature": 23.0, "humidity": 80}', b'{"temperature":"23"}',
                b'{"temperature":true}', b'{"temperature":NaN}']
        self.assertEqual(list(sensor.serial_lines(rows, "temperature")), [23.0])

    @patch.dict(sensor.os.environ, {"HOLON_INSECURE": "0"})
    @patch.object(sensor, "MiniWS")
    def test_single_home_entity_reaches_only_the_local_receiver(self, ws):
        name = "sensor.study"
        link = ws.return_value
        link.recv.side_effect = [
            {"type": "auth_required"}, {"type": "auth_ok"},
            {"type": "result", "id": 1, "success": True},
            {"type": "event", "id": 1, "event": {"a": {
                name: {"s": "101120", "a": {"unit_of_measurement": "Pa", "friendly_name": "Private name"}},
                "sensor.other": {"s": "9999"}}}},
        ]
        readings = sensor.home("wss://example.test/api/websocket", name, "pressure", "fixture")
        value = next(readings)
        readings.close()
        self.assertEqual(link.send.call_args.args[0], {"id": 1, "type": "subscribe_entities", "entity_ids": [name]})
        link.close.assert_called_once()
        with patch.object(sensor.http.client, "HTTPConnection") as connection:
            client = connection.return_value
            client.getresponse.return_value.status = 202
            sensor.send(7749, "k", value)
            connection.assert_called_once_with("127.0.0.1", 7749, timeout=5)
            method, path, body, headers = client.request.call_args.args
            self.assertEqual((method, path), ("POST", "/holon-event"))
            self.assertEqual(sensor.json.loads(body), {"value": 1011.2})
            self.assertEqual(headers["Authorization"], "Bearer k")
            self.assertNotIn("fixture", str(client.request.call_args))
            client.close.assert_called_once()

    def test_subscription_requires_units_and_fresh_evidence(self):
        state = {}
        name = "sensor.test"
        self.assertTrue(sensor.update(state, {"a": {name: {"s": "68", "a": {"unit_of_measurement": "°F"}}}}, name))
        self.assertEqual(sensor.scalar("temperature", state), 20)
        self.assertFalse(sensor.update(state, {"c": {"sensor.other": {"+": {"s": "59"}}}}, name))
        self.assertTrue(sensor.update(state, {"c": {name: {"+": {"s": "86"}}}}, name))
        self.assertEqual(sensor.scalar("temperature", state), 30)
        sensor.update(state, {"r": [name]}, name)
        self.assertIsNone(sensor.scalar("temperature", state))
        self.assertIsNone(sensor.scalar("presence", {"s": "on", "a": {"device_class": "proximity"}}))
        self.assertEqual(sensor.scalar("presence", {"s": "off", "a": {"device_class": "occupancy"}}), 0)
        self.assertIsNone(sensor.scalar("temperature", {"s": 34, "a": {"unit_of_measurement": "%"}}))
