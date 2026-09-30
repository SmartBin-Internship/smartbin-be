/**
 * Test script to simulate an IoT uplink over MQTT to ChirpStack Mosquitto broker.
 * Usage:
 *   node scripts/test-mqtt-uplink.js [devEui] [fillLevel] [battery]
 * Example:
 *   node scripts/test-mqtt-uplink.js EUI-PP-001001 75 90
 */

const mqtt = require('mqtt');
require('dotenv').config();

const brokerUrl =
  process.env.CHIRPSTACK_MQTT_BROKER_URL || 'mqtt://lora-dev.saatwash.com:1883';
const username = process.env.CHIRPSTACK_MQTT_USERNAME || 'chirpstack';
const password = process.env.CHIRPSTACK_MQTT_PASSWORD || 'chirpstack';

// Default to a real registered bin in the database ('0080e115061bf98c' or 'EUI-PP-001005')
const devEui = process.argv[2] || '0080e115061bf98c';
const fillLevel = parseInt(process.argv[3] || '78', 10);
const battery = parseInt(process.argv[4] || '94', 10);

const topic = `application/smartbin/device/${devEui}/event/up`;

const payload = {
  deduplicationId: `test-${Date.now()}`,
  time: new Date().toISOString(),
  deviceInfo: {
    tenantId: '8678347b-db07-45a0-857c-dda9053f4cb0',
    tenantName: 'ChirpStack',
    applicationId: 'smartbin',
    applicationName: 'Smart Bin Project',
    deviceName: `Bin-${devEui}`,
    devEui: devEui,
  },
  devEui: devEui,
  fPort: 1,
  data: '',
  object: {
    fillLevel: fillLevel,
    distance: 100 - fillLevel,
    battery: battery,
  },
  rxInfo: [
    {
      gatewayId: 'gateway-mock-1',
      rssi: -65,
      snr: 9.5,
    },
  ],
};

console.log(`Connecting to MQTT broker: ${brokerUrl}...`);

const client = mqtt.connect(brokerUrl, {
  username,
  password,
  connectTimeout: 5000,
});

client.on('connect', () => {
  console.log(`Connected successfully!`);
  console.log(`Publishing test uplink to topic: ${topic}`);
  console.log(`Payload:`, JSON.stringify(payload, null, 2));

  client.publish(topic, JSON.stringify(payload), { qos: 1 }, (err) => {
    if (err) {
      console.error(`Failed to publish:`, err.message);
    } else {
      console.log(`\nTest uplink published successfully!`);
      console.log(`Check your NestJS console to see the received event.`);
    }
    client.end();
  });
});

client.on('error', (err) => {
  console.error(`MQTT Error:`, err.message);
  client.end();
});
