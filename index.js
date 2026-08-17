const express = require('express');
const line = require('@line/bot-sdk');
const fs = require('fs');
const path = require('path');
const cors = require('cors');
const axios = require('axios');
const { createClient } = require('@supabase/supabase-js');

// Supabase Configuration
const supabaseUrl = 'https://pepbpozjiilxavubycjs.supabase.co';
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBlcGJwb3pqaWlseGF2dWJ5Y2pzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcxODA2MzksImV4cCI6MjA5Mjc1NjYzOX0.omFE-Z2WMzsPsamaW9wfCpNUNtDR8s43E3lNRQ0tjk4';
const supabase = createClient(supabaseUrl, supabaseKey);
const tableName = 'lineup-live-office1';

const config = {
  channelAccessToken: 'EmOGANDn1gEIAUX6TM3dYeAKUohNHLMPF98Hz+HhuFim5I7Lwx5hanqRlooUnVTWBjVquiE/riqE4RqMaxuAyf/cus+ziAUKu3wiMi1h7iN5kgXWWii6l+c1aXUyW20MvUobc28QKX/Cxbux73F2rAdB04t89/1O/w1cDnyilFU=',
  channelSecret: '739b9cbc65e6850ce941737ea1e0d7e6'
};

const app = express();
app.use(cors());

// Serve static images (Local temp for now)
const imagesDir = path.join(__dirname, 'public', 'images');
if (!fs.existsSync(imagesDir)) {
  fs.mkdirSync(imagesDir, { recursive: true });
}
app.use('/images', express.static(imagesDir));

// Memory cache for pairing text and multiple images
const pendingActions = {};

app.post('/webhook', line.middleware(config), (req, res) => {
  Promise
    .all(req.body.events.map(handleEvent))
    .then((result) => res.json(result))
    .catch((err) => {
      console.error(err);
      res.status(500).end();
    });
});

async function handleEvent(event) {
  if (event.type !== 'message') return Promise.resolve(null);

  const userId = event.source.userId;
  const now = Date.now();

  if (!pendingActions[userId]) {
    pendingActions[userId] = {
      imageUrls: [],
      status: null,
      diamonds: 0,
      replyToken: null,
      timer: null
    };
  }

  const headers = { Authorization: `Bearer ${config.channelAccessToken}` };
  const userAction = pendingActions[userId];

  // Clear existing timer if any
  if (userAction.timer) {
    clearTimeout(userAction.timer);
    userAction.timer = null;
  }

  // Always keep the latest reply token available
  userAction.replyToken = event.replyToken;

  try {
    if (!userAction.displayName) {
      try {
        let profileUrl = `https://api.line.me/v2/bot/profile/${userId}`;
        if (event.source.groupId) {
          profileUrl = `https://api.line.me/v2/bot/group/${event.source.groupId}/member/${userId}`;
        }
        const profileRes = await axios.get(profileUrl, { headers });
        userAction.displayName = profileRes.data.displayName;
        if (profileRes.data.pictureUrl) userAction.avatarUrl = profileRes.data.pictureUrl;
      } catch (e) {
        userAction.displayName = 'พนักงาน';
        userAction.avatarUrl = 'https://i.pravatar.cc/150';
      }
    }

    if (event.message.type === 'text') {
      const text = event.message.text.trim();
      let status = null;
      if (text.includes('เข้า')) status = 'in';
      else if (text.includes('ออก')) status = 'out';
      
      if (status) {
        userAction.status = status;
        userAction.time = now;
        
        // Parse diamonds if checking out
        if (status === 'out') {
          const diamondMatch = text.match(/เพชร\s*([0-9,\.]+)\s*([kK]?)/);
          if (diamondMatch) {
            let numStr = diamondMatch[1].replace(/,/g, '');
            let num = parseFloat(numStr);
            if (diamondMatch[2].toLowerCase() === 'k') {
              num = num * 1000;
            }
            userAction.diamonds = Math.round(num);
          }
        }
      }
    } else if (event.message.type === 'image') {
      const contentUrl = `https://api-data.line.me/v2/bot/message/${event.message.id}/content`;
      const imageRes = await axios.get(contentUrl, { headers, responseType: 'arraybuffer' });
      
      const filename = `${now}-${event.message.id}.jpg`;
      
      const { data, error } = await supabase.storage
        .from('checkin_photos')
        .upload(filename, imageRes.data, {
          contentType: 'image/jpeg',
          upsert: true
        });

      if (error) {
        console.error('Error uploading image to Supabase:', error);
      } else {
        const { data: publicUrlData } = supabase.storage
          .from('checkin_photos')
          .getPublicUrl(filename);
          
        userAction.imageUrls.push(publicUrlData.publicUrl);
      }
    }

    // Set a 5-second timer to finalize the action
    userAction.timer = setTimeout(async () => {
      const finalAction = pendingActions[userId];
      if (finalAction && finalAction.status && finalAction.imageUrls.length > 0) {
        
        const actionDate = new Date();
        const timeString = actionDate.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', hour12: false }) + ' น.';
        const dateString = actionDate.toLocaleDateString('th-TH', { day: '2-digit', month: 'short', year: 'numeric' });

        const newLog = {
          userId: userId,
          name: finalAction.displayName,
          time: timeString,
          date: dateString,
          status: finalAction.status,
          diamonds: finalAction.diamonds || 0,
          employeePhoto: finalAction.avatarUrl,
          checkinPhotos: finalAction.imageUrls,
          timestamp: actionDate.getTime(),
          verificationStatus: 'none',
          verified: false
        };

        // Insert to Supabase
        const { data, error } = await supabase
          .from(tableName)
          .insert([newLog]);
          
        if (error) {
          console.error("Error inserting to Supabase:", error);
        } else {
          console.log("Inserted to Supabase successfully.");
        }

        const statusText = newLog.status === 'in' ? 'เข้างาน' : 'ออกงาน';
        const diamondText = newLog.diamonds > 0 ? ` (ได้เพชร ${newLog.diamonds.toLocaleString()})` : '';
        const photosCount = finalAction.imageUrls.length;

        try {
          await axios.post('https://api.line.me/v2/bot/message/reply', {
            replyToken: finalAction.replyToken,
            messages: [{
              type: 'text',
              text: `บันทึกเวลา "${statusText}" ให้คุณ ${finalAction.displayName} เรียบร้อยครับ\nแนบรูปทั้งหมด ${photosCount} รูป${diamondText}`
            }]
          }, { headers: { ...headers, 'Content-Type': 'application/json' } });
        } catch(e) {
          console.error("Reply error:", e.response?.data || e.message);
        }

        delete pendingActions[userId];
      }
    }, 5000);

  } catch (error) {
    console.error('Error handling event:', error);
  }
}

app.get('/logs', async (req, res) => {
  const { data, error } = await supabase
    .from(tableName)
    .select('*')
    .order('timestamp', { ascending: false });
    
  if (error) {
    console.error("Error fetching logs:", error);
    return res.status(500).json({ error: error.message });
  }
  res.json(data || []);
});

// Update verification status
app.post('/logs/:id/verify', express.json(), async (req, res) => {
  const id = parseInt(req.params.id, 10);
  
  let updateData = {};
  if (req.body.status) {
    updateData.verificationStatus = req.body.status;
    updateData.verified = req.body.status === 'verified';
  } else {
    // legacy toggle fallback
    const { data: current } = await supabase.from(tableName).select('verified').eq('id', id).single();
    if (current) {
      updateData.verified = req.body.verified !== undefined ? req.body.verified : !current.verified;
      updateData.verificationStatus = updateData.verified ? 'verified' : 'none';
    }
  }

  const { data, error } = await supabase
    .from(tableName)
    .update(updateData)
    .eq('id', id)
    .select();

  if (error) {
    return res.status(500).json({ success: false, error: error.message });
  }
  res.json({ success: true, log: data?.[0] });
});

// Update diamonds count
app.post('/logs/:id/diamonds', express.json(), async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const { diamonds } = req.body;
  
  if (typeof diamonds === 'number') {
    const { data, error } = await supabase
      .from(tableName)
      .update({ diamonds })
      .eq('id', id)
      .select();

    if (error) {
      return res.status(500).json({ success: false, error: error.message });
    }
    res.json({ success: true, log: data?.[0] });
  } else {
    res.status(400).json({ success: false, error: 'Invalid input' });
  }
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Backend is running on port ${port} connected to Supabase`);
});
