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

// Local temp image storage removed to support Vercel Serverless

app.post('/webhook', line.middleware(config), async (req, res) => {
  try {
    const results = [];
    for (const event of req.body.events) {
      results.push(await handleEvent(event));
    }
    res.json(results);
  } catch (err) {
    console.error(err);
    res.status(500).end();
  }
});

async function handleEvent(event) {
  if (event.type !== 'message') return Promise.resolve(null);

  const userId = event.source.userId;
  const now = Date.now();
  const headers = { Authorization: `Bearer ${config.channelAccessToken}` };

  try {
    let displayName = 'พนักงาน';
    let avatarUrl = 'https://i.pravatar.cc/150';
    try {
      let profileUrl = `https://api.line.me/v2/bot/profile/${userId}`;
      if (event.source.groupId) {
        profileUrl = `https://api.line.me/v2/bot/group/${event.source.groupId}/member/${userId}`;
      }
      const profileRes = await axios.get(profileUrl, { headers });
      displayName = profileRes.data.displayName;
      if (profileRes.data.pictureUrl) avatarUrl = profileRes.data.pictureUrl;
    } catch (e) {
      console.error("Profile fetch error:", e.message);
    }

    if (event.message.type === 'text') {
      const text = event.message.text.trim();
      let status = null;
      if (text.includes('เข้า')) status = 'in';
      else if (text.includes('ออก')) status = 'out';
      
      if (status) {
        let diamonds = 0;
        if (status === 'out') {
          // รองรับคำผิด (เพชร, เพรช, เพร็ช, เพ็ชร, เพจ, เพช) และรองรับการพิมพ์ตัวเลขก่อนหรือหลังก็ได้
          const regex = /(?:เพชร|เพรช|เพร็ช|เพ็ชร|เพจ|เพช)\s*([0-9,\.]+)\s*([kK]?)|([0-9,\.]+)\s*([kK]?)\s*(?:เพชร|เพรช|เพร็ช|เพ็ชร|เพจ|เพช)/i;
          const diamondMatch = text.match(regex);
          if (diamondMatch) {
            let numStr = (diamondMatch[1] || diamondMatch[3]).replace(/,/g, '');
            let num = parseFloat(numStr);
            const kMultiplier = (diamondMatch[2] || diamondMatch[4] || '').toLowerCase() === 'k' ? 1000 : 1;
            diamonds = Math.round(num * kMultiplier);
          }
        }

        const fifteenMinsAgo = Date.now() - (15 * 60 * 1000);
        const { data: pending } = await supabase
          .from(tableName)
          .select('*')
          .eq('userId', userId)
          .eq('status', 'pending')
          .gte('timestamp', fifteenMinsAgo)
          .order('timestamp', { ascending: false })
          .limit(1)
          .single();

        if (pending) {
          const actionDate = new Date();
          const timeString = actionDate.toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false }) + ' น.';
          const dateString = actionDate.toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', day: '2-digit', month: 'short', year: 'numeric' });

          await supabase.from(tableName).update({
            status: status,
            diamonds: diamonds,
            time: timeString,
            date: dateString,
            timestamp: actionDate.getTime()
          }).eq('id', pending.id);

          const statusText = status === 'in' ? 'เข้างาน' : 'ออกงาน';
          const diamondText = diamonds > 0 ? ` (ได้เพชร ${diamonds.toLocaleString()})` : '';
          const photosCount = pending.checkinPhotos.length;

          await axios.post('https://api.line.me/v2/bot/message/reply', {
            replyToken: event.replyToken,
            messages: [{
              type: 'text',
              text: `บันทึกเวลา "${statusText}" ให้คุณ ${displayName} เรียบร้อยครับ\nแนบรูปทั้งหมด ${photosCount} รูป${diamondText}`
            }]
          }, { headers: { ...headers, 'Content-Type': 'application/json' } });
        } else {
          await axios.post('https://api.line.me/v2/bot/message/reply', {
            replyToken: event.replyToken,
            messages: [{
              type: 'text',
              text: `กรุณาส่งรูปถ่ายหน้างานก่อนพิมพ์ "${text}" ครับ 📸`
            }]
          }, { headers: { ...headers, 'Content-Type': 'application/json' } });
        }
      }
    } else if (event.message.type === 'image') {
      const contentUrl = `https://api-data.line.me/v2/bot/message/${event.message.id}/content`;
      const imageRes = await axios.get(contentUrl, { headers, responseType: 'arraybuffer' });
      const filename = `${now}-${event.message.id}.jpg`;
      
      const { data, error } = await supabase.storage
        .from('checkin_photos')
        .upload(filename, imageRes.data, { contentType: 'image/jpeg' });

      if (error) {
        console.error('Error uploading image:', error);
        return;
      }

      const { data: publicUrlData } = supabase.storage.from('checkin_photos').getPublicUrl(filename);
      const imageUrl = publicUrlData.publicUrl;

      const fifteenMinsAgo = Date.now() - (15 * 60 * 1000);
      const { data: pending } = await supabase
        .from(tableName)
        .select('*')
        .eq('userId', userId)
        .eq('status', 'pending')
        .gte('timestamp', fifteenMinsAgo)
        .order('timestamp', { ascending: false })
        .limit(1)
        .single();

      if (pending) {
        const newPhotos = [...(pending.checkinPhotos || []), imageUrl];
        await supabase.from(tableName).update({ checkinPhotos: newPhotos }).eq('id', pending.id);
      } else {
        await supabase.from(tableName).insert([{
          userId: userId,
          name: displayName,
          employeePhoto: avatarUrl,
          status: 'pending',
          checkinPhotos: [imageUrl],
          timestamp: Date.now(),
          diamonds: 0,
          verificationStatus: 'none',
          verified: false,
          time: '',
          date: ''
        }]);
      }
    }
  } catch (error) {
    console.error('Error handling event:', error);
  }
}

app.get('/logs', async (req, res) => {
  const { data, error } = await supabase
    .from(tableName)
    .select('*')
    .neq('status', 'pending')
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

module.exports = app;
