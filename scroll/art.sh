# 20 camera-sized JPEG, 20 phone screenshots in PNG, 10 page pictures in WebP. Needs ffmpeg.
cd "$(dirname "$0")/art" || exit 1
for n in $(seq 0 2 38); do
  ffmpeg -v error -y -f lavfi -i "gradients=s=504x378:seed=$n:n=4,noise=alls=20:allf=t,scale=4032:3024" -frames:v 1 -q:v 6 "p$n.jpg" &
done; wait
for n in $(seq 1 2 39); do
  ffmpeg -v error -y -f lavfi -i "gradients=s=1206x2622:seed=$n:n=6,format=rgb24,drawgrid=w=90:h=70:t=3:c=white@0.6" -frames:v 1 "p$n.png" &
done; wait
for n in $(seq 0 9); do ffmpeg -v error -y -f lavfi -i "gradients=s=1200x628:seed=9$n:n=3" -frames:v 1 "c$n.jpg"; done
