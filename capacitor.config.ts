/// <reference types="@capacitor/local-notifications" />
import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  // Not "app.onespace": that is the shipping Kotlin app, and installing over it would strand its data.
  appId: 'app.onespace.next',
  appName: 'Onespace',
  webDir: 'dist',
  plugins: {
    LocalNotifications: { smallIcon: 'ic_notification', iconColor: '#5546D6' },
    CapacitorSQLite: {
      iosDatabaseLocation: 'Library/CapacitorDatabase',
      iosIsEncryption: false,
      androidIsEncryption: false,
    },
  },
};

export default config;
